// A fake WebGPU for Node, which has none: `navigator.gpu`, `GPUBufferUsage`, `GPUMapMode` and a
// GPUDevice that records every call into a trace and runs the two known shaders on the CPU in f32
// (Math.fround after every operation), so the code reads back real-looking results.
//
// - **What it proves.** The CPU side and the command sequence: what's packed and written, the
//   buffers (sizes, usages, destroys), the pipelines and bind groups, every dispatch, copy, submit
//   and map, and how the read-back is decoded and ranked. Every run of the code sees the same fake,
//   so the emulation only has to be deterministic.
// - **What it doesn't.** A real GPU's f32 arithmetic (fused multiply-adds, its own order of
//   operations). On points clustered within a kilometre or so of the target, where f32 scores tie,
//   a real GPU keeps different pairs (README, "Known limits").
// - **Validation.** What WebGPU would refuse (a usage flag missing, a destroyed or unmapped buffer,
//   a bind group that doesn't fill the layout, a dispatch over the limit) is recorded as a
//   "validation" event rather than thrown, as WebGPU reports it through error scopes.
// - **The shaders** are known by the SHA-256 of their text: the phase-1 shader (inline in
//   gpu-midpoints.ts) and gpu-midpoints.wgsl. Any other text is recorded as unknown, and
//   its dispatches compute nothing.
//
// It imports nothing from the package, so a harness can run it against a reference implementation.
import { createHash } from 'node:crypto';

/** The WebGPU constants, as the spec numbers them. */
export const BufferUsage = Object.freeze({
  MAP_READ: 1,
  MAP_WRITE: 2,
  COPY_SRC: 4,
  COPY_DST: 8,
  INDEX: 16,
  VERTEX: 32,
  UNIFORM: 64,
  STORAGE: 128,
  INDIRECT: 256,
  QUERY_RESOLVE: 512,
});
export const MapMode = Object.freeze({ READ: 1, WRITE: 2 });

const toLetters = (hex: string) => hex.replace(/[0-9a-f]/g, (c) => 'abcdefghijklmnop'[Number.parseInt(c, 16)]);
/** SHA-256, written with the letters a-p for the hex digits 0-f. */
export const sha256 = (data: string | Uint8Array): string => toLetters(createHash('sha256').update(data).digest('hex'));

/** The SHA-256 (in letters) of the shaders' text. */
export const SHADER_DIGESTS: Record<string, 'phase1' | 'phase2'> = {
  // gpu-midpoints.ts L11-49, phase1ShaderSource's template literal (1,284 characters)
  fpjfapndllbaihjopfjdogbhhkkpecijdcbpgmgnjpokcnlopaigjdeiiommfnam: 'phase1',
  // gpu-midpoints.wgsl (2,365 bytes)
  gigfgejnpfbncceehadlajceompoiolkgjdiggojgipomecbhdpehimimoihhlne: 'phase2',
};

export interface FakeGpuOptions {
  /** false: no navigator.gpu at all */
  available?: boolean;
  /** null: requestAdapter resolves null */
  adapter?: null;
  /** 'reject': requestDevice rejects */
  requestDevice?: 'reject';
  /** the adapter's (and so the device's) limits */
  adapterLimits?: { maxBufferSize?: number; maxStorageBufferBindingSize?: number };
  /** the n-th mapAsync (counted from 1) rejects with an OperationError */
  failMapAt?: number;
  /** mapAsync resolves after a macrotask instead of a microtask */
  mapDelay?: boolean;
}

/** One recorded call: its name, then its arguments as plain values (ids for GPU objects). */
export type TraceEvent = (string | number | boolean | null | (string | number | null)[][] | string[])[];

export interface FakeGpu {
  trace: TraceEvent[];
  /** Resolve the newest device's `lost` promise, as a driver reset would. */
  loseDevice(reason?: string, message?: string): void;
  /** Put navigator, GPUBufferUsage and GPUMapMode back as they were. */
  restore(): void;
}

// ── The shaders, on the CPU ───────────────────────────────────────────────────

const f = Math.fround;
const NEG_BIG = f(-1.0e30);
const TINY = f(1.0e-20);
type Views = [Float32Array, Float32Array, Float32Array, Uint32Array, Float32Array, Float32Array];

function dot3(a: Float32Array, ai: number, b: Float32Array, bi: number): number {
  return f(f(f(a[ai] * b[bi]) + f(a[ai + 1] * b[bi + 1])) + f(a[ai + 2] * b[bi + 2]));
}

/** The phase-1 shader: the best B for each A. */
function phase1(i: number, [A, B, T, C, H, O]: Views): void {
  if (i >= C[0]) return;
  const ai = i * 4;
  let bestScore = NEG_BIG;
  let bestPairDot = NEG_BIG;
  let bestIdx = 0;
  let found = 0;
  const s = new Float32Array(3);
  for (let j = 0; j < 16384; j++) {
    if (j >= C[1]) break;
    const bi = j * 4;
    const pairDot = dot3(A, ai, B, bi);
    if (pairDot > H[0]) continue;
    s[0] = A[ai] + B[bi];
    s[1] = A[ai + 1] + B[bi + 1];
    s[2] = A[ai + 2] + B[bi + 2];
    const den2 = dot3(s, 0, s, 0);
    if (den2 <= TINY) continue;
    const midNum = dot3(s, 0, T, 0);
    const score = f(f(midNum * Math.abs(midNum)) / den2);
    if (found < 0.5 || score > bestScore || (score === bestScore && pairDot > bestPairDot)) {
      bestScore = score;
      bestPairDot = pairDot;
      bestIdx = j;
      found = 1;
    }
  }
  O[ai] = bestScore;
  O[ai + 1] = bestPairDot;
  O[ai + 2] = bestIdx;
  O[ai + 3] = found;
}

/** The phase-2 shader (gpu-midpoints.wgsl): the top 100 B for each A, replacing the worst slot. */
function phase2(i: number, [A, B, T, C, H, O]: Views): void {
  const K = 100;
  if (i >= C[0]) return;
  const ai = i * 4;
  const scores = new Float32Array(K);
  const pairDots = new Float32Array(K);
  const bIdxs = new Float32Array(K);
  let count = 0;
  let worstPos = 0;
  let worstScore = NEG_BIG;
  for (let k = 0; k < K; k++) scores[k] = NEG_BIG;
  const s = new Float32Array(3);
  const findWorst = () => {
    worstScore = scores[0];
    worstPos = 0;
    for (let k = 1; k < K; k++) {
      if (scores[k] < worstScore) {
        worstScore = scores[k];
        worstPos = k;
      }
    }
  };
  for (let j = 0; j < 16384; j++) {
    if (j >= C[1]) break;
    const bi = j * 4;
    const pairDot = dot3(A, ai, B, bi);
    if (pairDot > H[0]) continue;
    s[0] = A[ai] + B[bi];
    s[1] = A[ai + 1] + B[bi + 1];
    s[2] = A[ai + 2] + B[bi + 2];
    const den2 = dot3(s, 0, s, 0);
    if (den2 <= TINY) continue;
    const midNum = dot3(s, 0, T, 0);
    const score = f(f(midNum * Math.abs(midNum)) / den2);
    if (count >= K && score <= worstScore) continue;
    if (count < K) {
      scores[count] = score;
      pairDots[count] = pairDot;
      bIdxs[count] = j;
      count++;
      if (count === K) findWorst();
    } else {
      scores[worstPos] = score;
      pairDots[worstPos] = pairDot;
      bIdxs[worstPos] = j;
      findWorst();
    }
  }
  const base = i * K * 4;
  for (let k = 0; k < K; k++) {
    const o = base + k * 4;
    if (k < count) {
      O[o] = scores[k];
      O[o + 1] = pairDots[k];
      O[o + 2] = bIdxs[k];
      O[o + 3] = 1;
    } else {
      O[o] = NEG_BIG;
      O[o + 1] = NEG_BIG;
      O[o + 2] = -1;
      O[o + 3] = 0;
    }
  }
}

// ── The fake ──────────────────────────────────────────────────────────────────

interface FakeBuffer {
  size: number;
  usage: number;
  data: ArrayBuffer;
  destroyed: boolean;
  mapped: boolean;
  mapAsync(mode: number, offset?: number, size?: number): Promise<void>;
  getMappedRange(offset?: number, size?: number): ArrayBuffer;
  unmap(): void;
  destroy(): void;
}
interface FakeModule {
  kind: string;
}
interface FakePipeline {
  kind: string;
  getBindGroupLayout(index: number): object;
}
interface BindEntry {
  binding: number;
  resource: { buffer: FakeBuffer; offset?: number; size?: number };
}
interface FakeBindGroup {
  entries: BindEntry[];
}
interface PassState {
  pipeline?: FakePipeline;
  bindGroup?: FakeBindGroup;
}

/** Install the fake on globalThis. Each call gives a fresh adapter and a fresh trace. */
export function installFakeGpu(opts: FakeGpuOptions = {}): FakeGpu {
  const trace: TraceEvent[] = [];
  const rec = (...e: TraceEvent) => {
    trace.push(e);
  };
  const ids = new Map<object, string>();
  const counters: Record<string, number> = {};
  const name = (obj: object, kind: string) => {
    counters[kind] = (counters[kind] ?? 0) + 1;
    ids.set(obj, `${kind}#${counters[kind]}`);
  };
  const id = (obj: unknown): string => (obj !== null && typeof obj === 'object' ? (ids.get(obj) ?? 'foreign') : String(obj));
  let mapCount = 0;
  let loseNewest: ((info: { reason: string; message: string }) => void) | null = null;

  const limits = {
    maxBufferSize: 2 ** 28,
    maxStorageBufferBindingSize: 2 ** 27,
    maxComputeWorkgroupsPerDimension: 65535,
    ...(opts.adapterLimits ?? {}),
  };

  function makeBuffer(desc: { size: number; usage: number }): FakeBuffer {
    const buf: FakeBuffer = {
      size: desc.size,
      usage: desc.usage,
      data: new ArrayBuffer(desc.size),
      destroyed: false,
      mapped: false,
      mapAsync(mode, offset, size) {
        rec('mapAsync', id(buf), mode, offset ?? null, size ?? null);
        mapCount++;
        if (!(buf.usage & BufferUsage.MAP_READ)) rec('validation', 'mapAsync without MAP_READ', id(buf));
        if (buf.destroyed) rec('validation', 'mapAsync on a destroyed buffer', id(buf));
        if (opts.failMapAt === mapCount) {
          return Promise.reject(Object.assign(new Error('fake map failure'), { name: 'OperationError' }));
        }
        const done = () => {
          buf.mapped = true;
          rec('mapped', id(buf), sha256(new Uint8Array(buf.data)));
        };
        return opts.mapDelay
          ? new Promise<void>((resolve) =>
              setTimeout(() => {
                done();
                resolve();
              }, 0),
            )
          : Promise.resolve().then(done);
      },
      getMappedRange(offset, size) {
        rec('getMappedRange', id(buf), offset ?? null, size ?? null);
        if (!buf.mapped) rec('validation', 'getMappedRange on an unmapped buffer', id(buf));
        return buf.data;
      },
      unmap() {
        rec('unmap', id(buf));
        buf.mapped = false;
      },
      destroy() {
        rec('destroy', id(buf));
        buf.destroyed = true;
      },
    };
    return buf;
  }

  function writeBuffer(buffer: FakeBuffer, bufferOffset: number, data: ArrayBuffer | ArrayBufferView, dataOffset?: number, size?: number) {
    let bytes: Uint8Array;
    if (data instanceof ArrayBuffer) {
      // offsets and size in bytes
      const off = dataOffset ?? 0;
      bytes = new Uint8Array(data, off, size ?? data.byteLength - off);
    } else {
      // offsets and size in elements
      const el = (data as unknown as { BYTES_PER_ELEMENT: number }).BYTES_PER_ELEMENT;
      const off = (dataOffset ?? 0) * el;
      bytes = new Uint8Array(data.buffer, data.byteOffset + off, size !== undefined ? size * el : data.byteLength - off);
    }
    rec(
      'writeBuffer',
      id(buffer),
      bufferOffset,
      data instanceof ArrayBuffer ? 'ArrayBuffer' : data.constructor.name,
      dataOffset ?? null,
      size ?? null,
      bytes.byteLength,
      sha256(bytes),
    );
    if (!(buffer.usage & BufferUsage.COPY_DST)) rec('validation', 'writeBuffer without COPY_DST', id(buffer));
    if (buffer.destroyed) rec('validation', 'writeBuffer to a destroyed buffer', id(buffer));
    if (bufferOffset + bytes.byteLength > buffer.size) {
      rec('validation', 'writeBuffer past the end', id(buffer));
      return;
    }
    new Uint8Array(buffer.data, bufferOffset, bytes.byteLength).set(bytes);
  }

  const BINDINGS: [number, number, typeof Float32Array | typeof Uint32Array][] = [
    [0, BufferUsage.STORAGE, Float32Array],
    [1, BufferUsage.STORAGE, Float32Array],
    [2, BufferUsage.UNIFORM, Float32Array],
    [3, BufferUsage.UNIFORM, Uint32Array],
    [4, BufferUsage.UNIFORM, Float32Array],
    [5, BufferUsage.STORAGE, Float32Array],
  ];

  function runDispatch(state: PassState, x: number, y = 1, z = 1) {
    const { pipeline, bindGroup } = state;
    if (!pipeline || !bindGroup) {
      rec('validation', 'dispatch without a pipeline or a bind group');
      return;
    }
    if (x > limits.maxComputeWorkgroupsPerDimension) {
      rec('validation', 'dispatch over maxComputeWorkgroupsPerDimension', x);
      return;
    }
    const shader = pipeline.kind === 'phase1' ? phase1 : pipeline.kind === 'phase2' ? phase2 : null;
    if (!shader) {
      rec('unknown-shader-dispatch', pipeline.kind);
      return;
    }
    const byBinding = new Map(bindGroup.entries.map((e) => [e.binding, e.resource.buffer]));
    const views: (Float32Array | Uint32Array)[] = [];
    for (const [binding, usage, View] of BINDINGS) {
      const buf = byBinding.get(binding);
      if (!buf) {
        rec('validation', 'a binding is missing', binding);
        return;
      }
      if (!(buf.usage & usage)) rec('validation', 'a binding lacks its usage', binding, id(buf));
      if (buf.destroyed) rec('validation', 'a binding is destroyed', binding, id(buf));
      views.push(new View(buf.data));
    }
    const invocations = x * y * z * 64; // @workgroup_size(64) in both shaders
    for (let i = 0; i < invocations; i++) shader(i, views as Views);
  }

  function makeEncoder() {
    const commands: (() => void)[] = [];
    const encoder = {
      beginComputePass(desc?: unknown) {
        rec('beginComputePass', id(encoder), desc === undefined ? null : JSON.stringify(desc));
        const state: PassState = {};
        const pass = {
          setPipeline(p: FakePipeline) {
            rec('setPipeline', id(pass), id(p));
            state.pipeline = p;
          },
          setBindGroup(index: number, bg: FakeBindGroup) {
            rec('setBindGroup', id(pass), index, id(bg));
            if (index === 0) state.bindGroup = bg;
          },
          dispatchWorkgroups(x: number, y?: number, z?: number) {
            rec('dispatchWorkgroups', id(pass), x, y ?? null, z ?? null);
            const snapshot = { ...state };
            commands.push(() => runDispatch(snapshot, x, y, z));
          },
          end() {
            rec('end', id(pass));
          },
        };
        name(pass, 'pass');
        return pass;
      },
      copyBufferToBuffer(src: FakeBuffer, srcOffset: number, dst: FakeBuffer, dstOffset: number, size: number) {
        rec('copyBufferToBuffer', id(encoder), id(src), srcOffset, id(dst), dstOffset, size);
        if (!(src.usage & BufferUsage.COPY_SRC)) rec('validation', 'copy from a buffer without COPY_SRC', id(src));
        if (!(dst.usage & BufferUsage.COPY_DST)) rec('validation', 'copy to a buffer without COPY_DST', id(dst));
        commands.push(() => new Uint8Array(dst.data, dstOffset, size).set(new Uint8Array(src.data, srcOffset, size)));
      },
      finish() {
        const commandBuffer = { commands };
        name(commandBuffer, 'cmdbuf');
        rec('finish', id(encoder), id(commandBuffer));
        return commandBuffer;
      },
    };
    return encoder;
  }

  function makeDevice() {
    const device = {
      limits: { ...limits },
      lost: new Promise<{ reason: string; message: string }>((resolve) => {
        loseNewest = resolve;
      }),
      queue: {
        writeBuffer,
        submit(commandBuffers: { commands: (() => void)[] }[]) {
          rec('submit', commandBuffers.map(id));
          for (const cb of commandBuffers) for (const run of cb.commands) run();
        },
      },
      createBuffer(desc: { size: number; usage: number; mappedAtCreation?: boolean; label?: string }) {
        const buf = makeBuffer(desc);
        name(buf, 'buf');
        rec('createBuffer', id(buf), desc.size, desc.usage, desc.mappedAtCreation ?? null, desc.label ?? null);
        if (desc.size > device.limits.maxBufferSize) rec('validation', 'a buffer over maxBufferSize', id(buf));
        return buf;
      },
      createShaderModule(desc: { code: string }) {
        const digest = sha256(desc.code);
        const module: FakeModule = { kind: SHADER_DIGESTS[digest] ?? 'unknown' };
        name(module, 'module');
        rec('createShaderModule', id(module), module.kind, desc.code.length, digest);
        return module;
      },
      createComputePipeline(desc: { layout: unknown; compute: { module: FakeModule; entryPoint?: string } }) {
        const pipeline: FakePipeline = {
          kind: desc.compute.module.kind,
          getBindGroupLayout(index: number) {
            const layout = { index };
            name(layout, 'layout');
            rec('getBindGroupLayout', id(pipeline), index, id(layout));
            return layout;
          },
        };
        name(pipeline, 'pipeline');
        rec(
          'createComputePipeline',
          id(pipeline),
          typeof desc.layout === 'string' ? desc.layout : id(desc.layout),
          id(desc.compute.module),
          desc.compute.entryPoint ?? null,
        );
        return pipeline;
      },
      createBindGroup(desc: { layout: object; entries: BindEntry[] }) {
        const bindGroup: FakeBindGroup = { entries: desc.entries };
        name(bindGroup, 'bindgroup');
        rec(
          'createBindGroup',
          id(bindGroup),
          id(desc.layout),
          desc.entries.map((e) => [e.binding, id(e.resource.buffer), e.resource.offset ?? null, e.resource.size ?? null]),
        );
        const bindings = desc.entries
          .map((e) => e.binding)
          .sort((a, b) => a - b)
          .join(',');
        if (bindings !== '0,1,2,3,4,5') rec('validation', 'the bind group does not fill the layout', bindings);
        return bindGroup;
      },
      createCommandEncoder(desc?: unknown) {
        const encoder = makeEncoder();
        name(encoder, 'encoder');
        rec('createCommandEncoder', id(encoder), desc === undefined ? null : JSON.stringify(desc));
        return encoder;
      },
    };
    name(device, 'device');
    return device;
  }

  const adapter = {
    info: { vendor: 'fakevendor', architecture: 'fakearch', description: 'a fake adapter' },
    limits: { ...limits },
    async requestDevice(desc?: unknown) {
      rec('requestDevice', JSON.stringify(desc ?? null));
      if (opts.requestDevice === 'reject') throw new Error('fake requestDevice failure');
      return makeDevice();
    },
  };
  const gpu = {
    async requestAdapter(options?: unknown) {
      rec('requestAdapter', JSON.stringify(options ?? null));
      return opts.adapter === null ? null : adapter;
    },
  };

  const keys = ['navigator', 'GPUBufferUsage', 'GPUMapMode'] as const;
  const saved = keys.map((k) => [k, Object.getOwnPropertyDescriptor(globalThis, k)] as const);
  const define = (k: string, value: unknown) => Object.defineProperty(globalThis, k, { value, configurable: true, writable: true, enumerable: false });
  define('navigator', opts.available === false ? {} : { gpu });
  define('GPUBufferUsage', BufferUsage);
  define('GPUMapMode', MapMode);

  return {
    trace,
    loseDevice(reason = 'unknown', message = 'fake loss') {
      loseNewest?.({ reason, message });
    },
    restore() {
      for (const [k, d] of saved) {
        if (d) Object.defineProperty(globalThis, k, d);
        else delete (globalThis as Record<string, unknown>)[k];
      }
    },
  };
}
