// The mock is its own entry (D39): `@tpg-kit/client` never loads it, so a site's production bundle
// doesn't carry it, and the mock's runtime files import no test code (depcruise's
// no-runtime-imports-test-code holds that for the workspace; this walks the two entries' own graphs).
import { readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const SRC = dirname(fileURLToPath(import.meta.url));
const PKG = resolve(SRC, '..');

/** Every file a module reaches through its relative imports (static, dynamic, and re-exports). */
function graph(entry: string): Set<string> {
  const seen = new Set<string>();
  const visit = (file: string) => {
    if (seen.has(file)) return;
    seen.add(file);
    const text = readFileSync(file, 'utf8');
    for (const m of text.matchAll(/(?:from\s+|import\s*\(\s*|import\s+)['"](\.{1,2}\/[^'"]+)['"]/g)) {
      const target = resolve(dirname(file), m[1]);
      const candidates = [`${target}.ts`, join(target, 'index.ts'), target];
      const found = candidates.find((c) => {
        try {
          readFileSync(c);
          return true;
        } catch {
          return false;
        }
      });
      if (!found) throw new Error(`${relative(SRC, file)} imports ${m[1]}, which doesn't resolve`);
      visit(found);
    }
  };
  visit(entry);
  return new Set([...seen].map((f) => relative(SRC, f).replace(/\\/g, '/')));
}

describe('the mock entry', () => {
  it('is @tpg-kit/client/mock, beside the main entry', () => {
    const pkg = JSON.parse(readFileSync(join(PKG, 'package.json'), 'utf8')) as { exports: Record<string, string> };
    expect(pkg.exports).toEqual({ '.': './src/index.ts', './mock': './src/mock/index.ts', './contract': './src/contract.test-utils.ts' });
  });

  it("isn't loaded by @tpg-kit/client", () => {
    const main = graph(join(SRC, 'index.ts'));
    expect([...main].filter((f) => f.startsWith('mock/'))).toEqual([]);
    expect(main.has('client.ts')).toBe(true);
  });

  it('imports no test code', () => {
    const mock = graph(join(SRC, 'mock', 'index.ts'));
    expect([...mock].filter((f) => /\.test(?:-utils)?\.ts$|__fixtures__/.test(f))).toEqual([]);
    expect(mock.has('mock/worker/index.ts')).toBe(true);
  });
});

describe('the contract entry', () => {
  // @tpg-kit/client/contract: the contract suite, for apps/worker's subject. Its file is test
  // code by name (*.test-utils.ts), so depcruise's no-runtime-imports-test-code keeps it out of
  // every runtime file; and neither runtime entry reaches it.
  it('is the suite, a test file by name', () => {
    const pkg = JSON.parse(readFileSync(join(PKG, 'package.json'), 'utf8')) as { exports: Record<string, string> };
    expect(pkg.exports['./contract']).toMatch(/\.test-utils\.ts$/);
  });

  it('is loaded by neither @tpg-kit/client nor its mock', () => {
    for (const entry of [join(SRC, 'index.ts'), join(SRC, 'mock', 'index.ts')]) {
      expect(graph(entry).has('contract.test-utils.ts')).toBe(false);
    }
  });
});
