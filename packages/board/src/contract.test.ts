// Two files are bundled on their own by other runtimes, so they must stay import-free:
// live-feed.ts is the contract with the Cloudflare Worker (its types, and livePlayerId, which the
// host tool's public ids and the Worker must compute the same way), and page-meta.ts is what the
// Pages Function that writes a board link's preview bundles with no aliases. An import in either
// would pull the rest of the package (and its dependencies) into those bundles.

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const source = (file: string): string => readFileSync(new URL(`./${file}`, import.meta.url), 'utf8');

const IMPORT = /^\s*import[\s{*'"]/m;
const RE_EXPORT = /^\s*export\s+(type\s+)?(\*(\s+as\s+\w+)?|\{[^}]*\})\s*from\s/m;
const DYNAMIC = /\b(import|require)\s*\(/;

describe('the files the Worker and the Pages Function bundle on their own', () => {
  it.each(['live-feed.ts', 'page-meta.ts'])('%s imports nothing', (file) => {
    const text = source(file);
    expect(text).not.toMatch(IMPORT);
    expect(text).not.toMatch(RE_EXPORT);
    expect(text).not.toMatch(DYNAMIC);
  });

  it('would see an import if one came in', () => {
    // The patterns are live: the snapshot module, which imports, trips them.
    expect(source('snapshot.ts')).toMatch(IMPORT);
    expect(source('snapshot.ts')).toMatch(RE_EXPORT);
    expect("export { BOARD_TABS } from './page-meta';").toMatch(RE_EXPORT);
    expect('const m = await import("./x");').toMatch(DYNAMIC);
  });
});
