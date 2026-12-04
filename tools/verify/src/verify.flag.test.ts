// Published proofs keep verifying whatever the fairDraw flag says (CLAUDE.md, "Feature flags": flags
// gate making new state, never honouring old state). The flag is the host tool's; nothing on the way to
// this page reads it: the manifest gates neither the tool nor its route, and the page and this
// package import no flag.
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import verify from './tool';

const src = dirname(fileURLToPath(import.meta.url));
const runtime = readdirSync(src).filter((f) => /\.tsx?$/.test(f) && !/\.test(-utils)?\.tsx?$/.test(f));

describe('the verify page and the fairDraw flag', () => {
  it('is a route no flag gates: standalone, unlisted, at /verify', () => {
    expect(verify.flag).toBeUndefined();
    expect(verify.flags).toBeUndefined();
    expect(verify.status).toBe('unlisted');
    expect(verify.routes).toHaveLength(1);
    const [route] = verify.routes;
    expect({ path: route.path, name: route.name, standalone: route.standalone }).toEqual({ path: '/verify', name: 'verify', standalone: true });
    expect('flag' in route).toBe(false);
  });

  it('reads no flag', () => {
    expect(runtime.sort()).toEqual(['Verify.tsx', 'tool.ts']);
    for (const file of runtime) {
      const text = readFileSync(join(src, file), 'utf8');
      // The flag's name as a string (a comment may name it), or anything that reads a flag.
      expect(text, file).not.toMatch(/@tpg-kit\/shell\/flags|flagEnabled|flagSnapshot|['"`]fairDraw['"`]/);
    }
  });
});
