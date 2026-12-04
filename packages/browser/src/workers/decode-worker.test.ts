// The decode handler's libheif option (D41): libheif-js comes in through `libheif`. Without it a HEIC
// request is answered with an error and TIFF still decodes; with it, it's loaded at each HEIC
// request and never for TIFF, and its factory is handed the site's wasm URL.
// (decode.golden.test.ts has the handler against the recording.)
import UTIF from 'utif';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDecodeHandler, type LibheifFactory } from './decode-worker';

// biome-ignore lint/suspicious/noExplicitAny: globals
const g = globalThis as any;
const drawn: string[] = [];

beforeEach(() => {
  drawn.length = 0;
  g.ImageData = class {
    constructor(
      readonly data: Uint8ClampedArray,
      readonly width: number,
      readonly height: number,
    ) {}
  };
  g.OffscreenCanvas = class {
    getContext() {
      return {
        putImageData: (img: { width: number; height: number; data: Uint8ClampedArray }) => drawn.push(`${img.width}x${img.height}:${img.data.join(',')}`),
      };
    }
    async convertToBlob(opts: { type: string }) {
      return new Blob(['jpeg'], { type: opts.type });
    }
  };
});
afterEach(() => {
  delete g.ImageData;
  delete g.OffscreenCanvas;
});

const tiff = () =>
  (UTIF as unknown as { encodeImage(rgba: Uint8Array, w: number, h: number): ArrayBuffer }).encodeImage(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]), 2, 1);

/** A libheif whose one image is 1×1 and displays as 9, 8, 7, 6. */
const factory: LibheifFactory = (opts) => {
  queueMicrotask(opts.onRuntimeInitialized);
  return {
    HeifDecoder: class {
      decode() {
        return [
          {
            handle: 1,
            get_width: () => 1,
            get_height: () => 1,
            display(target: { data: Uint8ClampedArray }, done: (out: unknown) => void) {
              target.data.set([9, 8, 7, 6]);
              done(target);
            },
          },
        ];
      }
    },
    heif_image_handle_is_primary_image: () => 1,
  };
};

describe('the decode handler', () => {
  it('without libheif: HEIC answers "No HEIC decoder in this worker", TIFF still decodes', async () => {
    const replies: Array<{ blob?: Blob; error?: string }> = [];
    const handle = createDecodeHandler((m) => replies.push(m));
    await handle({ kind: 'heif', buffer: new ArrayBuffer(16) });
    await handle({ kind: 'tiff', buffer: tiff() });
    expect(replies[0]).toEqual({ error: 'No HEIC decoder in this worker' });
    expect(replies[1].blob?.type).toBe('image/jpeg');
    expect(drawn).toEqual(['2x1:1,2,3,4,5,6,7,8']);
  });

  it('loads libheif at each HEIC request, never for TIFF, and hands its factory the wasm URL', async () => {
    const located: string[] = [];
    const libheif = vi.fn(async () => ({
      factory: ((opts) => {
        located.push(opts.locateFile());
        return factory(opts);
      }) as LibheifFactory,
      wasmUrl: 'https://example.invalid/assets/libheif.wasm',
    }));
    const replies: Array<{ blob?: Blob; error?: string }> = [];
    const handle = createDecodeHandler((m) => replies.push(m), { libheif });
    await handle({ kind: 'tiff', buffer: tiff() });
    expect(libheif).not.toHaveBeenCalled();
    await handle({ kind: 'heif', buffer: new ArrayBuffer(16) });
    await handle({ kind: 'heif', buffer: new ArrayBuffer(16) });
    expect(libheif).toHaveBeenCalledTimes(2);
    expect(located).toEqual(['https://example.invalid/assets/libheif.wasm', 'https://example.invalid/assets/libheif.wasm']);
    expect(replies.map((r) => r.blob?.type ?? r.error)).toEqual(['image/jpeg', 'image/jpeg', 'image/jpeg']);
    expect(drawn.slice(1)).toEqual(['1x1:9,8,7,6', '1x1:9,8,7,6']);
  });

  it('a libheif that fails to load answers with its error', async () => {
    const replies: unknown[] = [];
    const handle = createDecodeHandler((m) => replies.push(m), {
      libheif: () => Promise.reject(new Error('Failed to fetch dynamically imported module')),
    });
    await handle({ kind: 'heif', buffer: new ArrayBuffer(16) });
    expect(replies).toEqual([{ error: 'Failed to fetch dynamically imported module' }]);
  });
});
