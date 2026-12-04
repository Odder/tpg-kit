// The phase-2 shader reaches the code without bundler-only syntax (D39). Rather than importing
// gpu-midpoints.wgsl with Vite's `?raw`, the package imports gpu-midpoints.wgsl.ts, a
// string module generated from the .wgsl and committed. These tests keep the three in step:
//
// - the .wgsl is the reference shader, byte for byte (its git blob id);
// - the generated module is exactly what renderShaderModule() makes of it, which is what Vite's
//   ?raw loader compiles the import to (vite 6.4.1, plugin vite:asset, load():
//   `export default ${JSON.stringify(await fsp.readFile(file, "utf-8"))}`), under a header;
// - its default export is the .wgsl's text.
//
// After changing the .wgsl, rewrite the module with the command in REGENERATE (vitest -u on this
// file). CI never runs with -u, so a stale module fails here.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/** The command that rewrites gpu-midpoints.wgsl.ts after gpu-midpoints.wgsl changes. Never run in CI. */
const REGENERATE = 'pnpm --filter @tpg-kit/geo-gpu exec vitest run -u src/shader.test.ts';

/** The reference shader's git blob id. */
const PINNED_BLOB = '243fa3795ebf0e932346a0b1372782421f12bb3f';

/** gpu-midpoints.wgsl.ts, exactly as committed. */
function renderShaderModule(text: string): string {
  return [
    `// @tpg-kit/geo-gpu: generated from src/gpu-midpoints.wgsl. Don't edit it; run \`${REGENERATE}\`.`,
    "// The phase-2 shader, byte for byte, as Vite's ?raw import would give it (D39: no",
    '// bundler-only syntax in a package).',
    `export default ${JSON.stringify(text)};`,
    '',
  ].join('\n');
}

const wgslBytes = () => readFileSync(new URL('./gpu-midpoints.wgsl', import.meta.url));
const gitBlobId = (bytes: Uint8Array) => createHash('sha1').update(`blob ${bytes.byteLength}\0`).update(bytes).digest('hex');

describe('gpu-midpoints.wgsl', () => {
  it('is the reference shader, byte for byte', () => {
    expect(gitBlobId(wgslBytes())).toBe(PINNED_BLOB);
  });

  it('is plain ASCII with LF line endings and no BOM, so its text is its bytes', () => {
    const bytes = wgslBytes();
    expect(bytes.every((b) => b === 0x0a || (b >= 0x20 && b < 0x7f))).toBe(true);
    expect(Buffer.from(bytes.toString('utf8'), 'utf8').equals(bytes)).toBe(true);
  });

  it('keeps K_PER_A at 100, as gpu-midpoints.ts\'s constant ("Must match shader constant")', () => {
    const wgsl = wgslBytes().toString('utf8');
    expect(wgsl.split('\n')[0]).toBe('const K_PER_A: u32 = 100u;');
    expect(wgsl.match(/array<f32, (\d+)>/g)).toEqual(['array<f32, 100>', 'array<f32, 100>', 'array<f32, 100>']);
    const ts = readFileSync(new URL('./gpu-midpoints.ts', import.meta.url), 'utf8');
    expect(ts).toContain('const K_PER_A = 100; // Must match shader constant');
  });
});

describe('gpu-midpoints.wgsl.ts', () => {
  it('is what the .wgsl renders to', async () => {
    await expect(renderShaderModule(wgslBytes().toString('utf8'))).toMatchFileSnapshot('./gpu-midpoints.wgsl.ts');
  });

  it("exports the .wgsl's text, byte for byte", async () => {
    const { default: shader } = await import('./gpu-midpoints.wgsl.ts');
    expect(typeof shader).toBe('string');
    expect(Buffer.from(shader, 'utf8').equals(wgslBytes())).toBe(true);
  });

  it('is what gpu-midpoints.ts imports, in place of the ?raw import', () => {
    const ts = readFileSync(new URL('./gpu-midpoints.ts', import.meta.url), 'utf8');
    expect(ts.split('\n')[3]).toBe("import phase2ShaderSource from './gpu-midpoints.wgsl.ts';");
    expect(ts).not.toContain('?raw');
  });

  it('says how to regenerate it, with a command that updates this file only', () => {
    const module = readFileSync(new URL('./gpu-midpoints.wgsl.ts', import.meta.url), 'utf8');
    expect(module.split('\n')[0]).toContain(REGENERATE);
    expect(REGENERATE).toMatch(/vitest run -u src\/shader\.test\.ts$/);
  });
});
