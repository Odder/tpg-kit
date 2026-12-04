// The goldens' record mode (goldens.test-utils.ts). Off, a handle never keeps a recording, so every
// test compares; on, it keeps one per case and writes the file in its format, with the neutral source
// and the versions this run used, and nothing when a case is missing. The goldens here are scratch
// files in the OS's temp folder.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { fromGoldens, type Run, RUNS, toGoldens } from './equiv.test-utils';
import { BY_ID, expectSource, NEUTRAL_SOURCE, openGolden, RECORD_ENV, recording, withoutMeta } from './goldens.test-utils';

const dir = mkdtempSync(join(tmpdir(), 'tpg-goldens-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const before = process.env[RECORD_ENV];
afterEach(() => {
  if (before === undefined) delete process.env[RECORD_ENV];
  else process.env[RECORD_ENV] = before;
});
const on = () => {
  process.env[RECORD_ENV] = '1';
};
const off = () => {
  delete process.env[RECORD_ENV];
};

let n = 0;
/** A scratch golden holding `value`, written as the committed ones are. */
function scratch(value: unknown): string {
  const path = join(dir, `g${++n}.json`);
  writeFileSync(path, `${JSON.stringify(value, null, 1)}\n`);
  return path;
}
const read = (path: string) => readFileSync(path, 'utf8');
const VITEST = JSON.parse(read(join(dirname(fileURLToPath(import.meta.url)), 'node_modules/vitest/package.json'))).version as string;

describe('off (the default)', () => {
  it('compares: record() keeps nothing and says so, whatever it is given', () => {
    off();
    expect(recording()).toBe(false);
    const path = scratch({ a: 1 });
    const g = openGolden(import.meta.url, path, { ids: ['a'] });
    expect(g.record('a', 2)).toBe(false);
    expect(g.recordAll({ a: 2 })).toBe(false);
    expect(() => g.write()).toThrow(/not recording/);
    expect(read(path)).toBe('{\n "a": 1\n}\n');
  });

  it('only TPG_RECORD_GOLDENS=1 records', () => {
    for (const v of ['', '0', 'true', 'yes']) {
      process.env[RECORD_ENV] = v;
      expect(recording(), JSON.stringify(v)).toBe(false);
    }
    on();
    expect(recording()).toBe(true);
  });
});

describe('on', () => {
  it('writes the cases in the file’s order, after the neutral source and the run’s versions', () => {
    on();
    const path = scratch({ source: 'team-tpg-tools x @ old', recordedWith: { vitest: '0.0.0' }, b: 'old', a: 'old' });
    const g = openGolden(import.meta.url, path, { ids: ['b', 'a'] });
    expect(g.record('a', [1, 'one'])).toBe(true);
    expect(g.record('b', { two: 2 })).toBe(true);
    g.write();
    const text = read(path);
    const out = JSON.parse(text);
    expect(Object.keys(out)).toEqual(['source', 'recordedWith', 'b', 'a']);
    expect(out.source).toMatch(NEUTRAL_SOURCE);
    expect(out.source).toMatch(/^tpg-kit tooling\/vitest\/goldens\.test\.ts @ [0-9a-f]{10}( |$)/);
    expect(out.recordedWith).toEqual({ vitest: VITEST });
    expect(withoutMeta(out)).toEqual({ b: { two: 2 }, a: [1, 'one'] });
    expect(text).toBe(`${JSON.stringify(out, null, 1)}\n`);
  });

  it('names the packages the committed file names, or those it is given', () => {
    on();
    const a = scratch({ source: 's', recordedWith: { 'solid-js': '1', vitest: '1' }, x: 0 });
    const g = openGolden(import.meta.url, a, { ids: ['x'] });
    g.record('x', 1);
    g.write();
    expect(Object.keys(JSON.parse(read(a)).recordedWith)).toEqual(['solid-js', 'vitest']);
    const b = scratch({ x: 0 });
    const h = openGolden(import.meta.url, b, { ids: ['x'], recordedWith: ['jsdom', 'vitest'] });
    h.record('x', 1);
    h.write();
    expect(Object.keys(JSON.parse(read(b)).recordedWith)).toEqual(['jsdom', 'vitest']);
  });

  it('writes nothing while a case is missing, and refuses a case it does not record or one twice', () => {
    on();
    const path = scratch({ a: 'old', b: 'old' });
    const g = openGolden(import.meta.url, path, { ids: ['a', 'b'] });
    g.record('a', 'new');
    expect(() => g.write()).toThrow(/not written: 1 of 2 cases did not record/);
    expect(read(path)).toBe(`${JSON.stringify({ a: 'old', b: 'old' }, null, 1)}\n`);
    expect(() => g.record('c', 'new')).toThrow(/not one of the cases/);
    expect(() => g.record('a', 'again')).toThrow(/recorded twice/);
  });

  it('records a file whole: the provenance, then its fields', () => {
    on();
    const path = scratch({ source: 'old', stories: { a: 1 } });
    const g = openGolden(import.meta.url, path);
    expect(g.recordAll({ stories: { a: 2 } })).toBe(true);
    g.write();
    const out = JSON.parse(read(path));
    expect(Object.keys(out)).toEqual(['source', 'recordedWith', 'stories']);
    expect(out.stories).toEqual({ a: 2 });
  });

  it('a shared file keeps the other tests’ cases, in the file’s order, whoever writes first', () => {
    on();
    const path = scratch({ a: 'old a', b: 'old b', c: 'old c' });
    const shared = ['a', 'b', 'c', 'd'];
    const one = openGolden(import.meta.url, path, { ids: ['b'], shared });
    const two = openGolden(import.meta.url, path, { ids: ['a', 'd'], shared });
    two.record('d', 'new d');
    two.record('a', 'new a');
    one.record('b', 'new b');
    two.write();
    one.write();
    expect(withoutMeta(JSON.parse(read(path)))).toEqual({ a: 'new a', b: 'new b', c: 'old c', d: 'new d' });
    expect(Object.keys(JSON.parse(read(path)))).toEqual(['source', 'recordedWith', 'a', 'b', 'c', 'd']);
  });

  it('a shared file is not written when one of this test’s own cases did not record', () => {
    on();
    const path = scratch({ a: 'old a', b: 'old b' });
    const before = read(path);
    const g = openGolden(import.meta.url, path, { ids: ['a', 'b'], shared: ['a', 'b'] });
    g.record('a', 'new a');
    expect(() => g.write()).toThrow(/not written: 1 of 2 cases did not record/);
    expect(read(path)).toBe(before);
  });

  it('a format that writes text writes it as it is', () => {
    on();
    const path = scratch({ a: 1 });
    const g = openGolden(import.meta.url, path, { ids: ['a'], format: { build: (cases) => `${cases.map(([id, v]) => `${id}=${v}`).join('\n')}\n` } });
    g.record('a', 7);
    g.write();
    expect(read(path)).toBe('a=7\n');
  });

  it('BY_ID and RUNS read back what they wrote', () => {
    const p = { source: 's', recordedWith: { vitest: VITEST } };
    expect(BY_ID.parse?.(BY_ID.build([['x', 1]], p, {}))).toEqual([['x', 1]]);
    const run = (dom: string): Run => ({
      frames: [
        { step: 'mount', dom, bodyStyle: '' },
        { step: 'dispose', dom: '', bodyStyle: '' },
      ],
      log: ['l'],
      storage: { k: 'v' },
    });
    const runs: [string, Run][] = [
      ['one', run('<div>\n')],
      ['two', run('<div>\n')],
    ];
    const built = RUNS.build(runs, p, {});
    expect(built).toEqual(toGoldens(runs, 's', p.recordedWith));
    expect(RUNS.parse?.(built)).toEqual(runs);
    expect(fromGoldens(built as never, 'two')).toEqual(runs[1][1]);
  });
});

describe('the source assertions', () => {
  it('accept the neutral source a recording here writes, and nothing else', () => {
    expectSource(`tpg-kit ui/x.test.ts @ ${'a'.repeat(10)}`);
    expectSource(`tpg-kit ui/x.test.ts @ ${'a'.repeat(10)} + uncommitted changes`);
    expect(() => expectSource('team-tpg-tools src/y.ts @ 61fa6eb9a0e5d99ca1c9938046b416251b344223')).toThrow();
    expect(() => expectSource(`tpg-kit @ ${'a'.repeat(10)}`)).toThrow();
    expect(() => expectSource(`copied from tpg-kit ui/x.test.ts @ ${'a'.repeat(10)}`)).toThrow();
    expect(() => expectSource(`tpg-kit ui/x.test.ts @ ${'1'.repeat(40)}`)).toThrow();
    expect(() => expectSource(`tpg-kit ui/x.test.ts @ ${'a'.repeat(10)} and more`)).toThrow();
    expect(() => expectSource(undefined)).toThrow();
  });
});
