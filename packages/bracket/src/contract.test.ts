// page-meta.ts is bundled on its own by the Pages Function that writes a shared tournament link's
// preview (with no aliases), so it must stay import-free: an import would pull the rest of the
// package, and its dependencies, into that bundle.

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const source = (file: string): string => readFileSync(new URL(`./${file}`, import.meta.url), 'utf8');

const IMPORT = /^\s*import[\s{*'"]/m;
const RE_EXPORT = /^\s*export\s+(type\s+)?(\*(\s+as\s+\w+)?|\{[^}]*\})\s*from\s/m;
const DYNAMIC = /\b(import|require)\s*\(/;

describe('the file the Pages Function bundles on its own', () => {
  it('page-meta.ts imports nothing', () => {
    const text = source('page-meta.ts');
    expect(text).not.toMatch(IMPORT);
    expect(text).not.toMatch(RE_EXPORT);
    expect(text).not.toMatch(DYNAMIC);
  });

  it('would see an import if one came in', () => {
    // The patterns are live: challonge.ts, which imports and re-exports, trips them.
    expect(source('challonge.ts')).toMatch(IMPORT);
    expect(source('challonge.ts')).toMatch(RE_EXPORT);
    expect('const m = await import("./x");').toMatch(DYNAMIC);
  });
});
