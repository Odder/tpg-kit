// The digest goldens' helper (tooling/vitest/digests.test-utils.ts): a changed, missing or
// extra digest fails, a value no test compares is found, and the record mode writes what was checked
// in the fixture's layout. The helper has no vitest project of its own (tooling/vitest/README.md,
// "Digest goldens"), so its checks run here, in a package whose golden test uses it.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import {
  allPassed,
  at,
  compare,
  digestGoldens,
  digestsFile,
  layout,
  RECORD_ENV,
  record,
  recordingFrom,
  uncovered,
} from '../../../tooling/vitest/digests.test-utils';

const A = 'a'.repeat(64);
const B = 'b'.repeat(64);

describe('the fixture', () => {
  it('sits in __fixtures__ beside its test, named after it', () => {
    expect(digestsFile(join('pkg', 'src', 'x.golden.test.ts'))).toBe(join('pkg', 'src', '__fixtures__', 'x.digests.json'));
    expect(digestsFile(join('src', 'a.b-c.golden.test.ts'))).toBe(join('src', '__fixtures__', 'a.b-c.digests.json'));
    expect(() => digestsFile('x.test.ts')).toThrow('*.golden.test.ts');
  });

  it('is laid out with its keys sorted at every depth, arrays as they are', () => {
    expect(layout({ b: [3, 1, { d: 1, c: 2 }], a: { z: 'x', y: B } })).toBe(
      `{\n  "a": {\n    "y": "${B}",\n    "z": "x"\n  },\n  "b": [\n    3,\n    1,\n    {\n      "c": 2,\n      "d": 1\n    }\n  ]\n}\n`,
    );
  });

  it('is read by path, an array by index', () => {
    const f = { T: { k: [1, A] } };
    expect(at(f, ['T', 'k', '1'])).toBe(A);
    expect(at(f, ['T', 'missing'])).toBeUndefined();
    expect(at(f, ['T', 'k', '1', 'deeper'])).toBeUndefined();
  });
});

describe('the compare', () => {
  const pinned = { GOLDEN: { one: A, two: [2, B] } };

  it('passes the same values', () => {
    compare(pinned, ['GOLDEN'], { two: [2, B], one: A }, 'x');
    compare(pinned, ['GOLDEN', 'two'], [2, B], 'x');
  });

  it('fails a changed digest, a missing entry and an extra one', () => {
    expect(() => compare(pinned, ['GOLDEN', 'one'], B, 'x')).toThrow();
    expect(() => compare(pinned, ['GOLDEN', 'two'], [3, B], 'x')).toThrow();
    expect(() => compare(pinned, ['GOLDEN'], { one: A }, 'x')).toThrow();
    expect(() => compare(pinned, ['GOLDEN'], { one: A, two: [2, B], three: A }, 'x')).toThrow();
    expect(() => compare(pinned, ['GOLDEN', 'three'], A, 'x')).toThrow('the fixture has no value here');
  });

  it('finds every value no checked path reaches', () => {
    const f = { T: { a: A, b: [1, B] }, U: A, V: {} };
    expect(uncovered(f, [])).toEqual(['T › a', 'T › b › 0', 'T › b › 1', 'U', 'V']);
    expect(uncovered(f, [['T'], ['V']])).toEqual(['U']);
    expect(uncovered(f, [['T', 'a'], ['T', 'b', '1'], ['U'], ['V']])).toEqual(['T › b › 0']);
  });
});

describe('the switch', () => {
  it('records only when it is exactly 1, and compares otherwise', () => {
    expect(recordingFrom({})).toBe(false);
    expect(recordingFrom({ [RECORD_ENV]: '1' })).toBe(true);
    for (const v of ['', '0', 'true', 'yes', ' 1']) expect(recordingFrom({ [RECORD_ENV]: v })).toBe(false);
  });

  it('is what a golden test uses when it names no mode', () => {
    expect(byDefault.recording).toBe(recordingFrom(process.env));
  });

  it('writes a file only when it had tests and every one passed', () => {
    const t = (state: string) => ({ result: { state } }) as Parameters<typeof allPassed>[0][number];
    expect(allPassed([])).toBe(false);
    expect(allPassed([t('pass'), t('pass')])).toBe(true);
    expect(allPassed([t('pass'), t('fail')])).toBe(false);
    expect(allPassed([t('pass'), t('skip')])).toBe(false);
    expect(allPassed([t('pass'), { result: undefined }])).toBe(false);
  });
});

describe('the record mode', () => {
  it('keeps what each check was given, a table merged entry by entry', () => {
    const into: Record<string, unknown> = {};
    record(into, ['GOLDEN', 'one'], A, 'x');
    record(into, ['GOLDEN'], { two: [2, B] }, 'x');
    record(into, ['GOLDEN', 'two'], [2, B], 'x');
    record(into, ['GOLDEN', 'gone'], undefined, 'x');
    record(into, ['FIND_ME'], B, 'x');
    expect(layout(into)).toBe(layout({ FIND_ME: B, GOLDEN: { one: A, two: [2, B] } }));
  });

  it('refuses two different values for one place', () => {
    const into: Record<string, unknown> = {};
    record(into, ['GOLDEN', 'one'], A, 'x');
    expect(() => record(into, ['GOLDEN', 'one'], B, 'x')).toThrow('recorded twice');
    expect(() => record(into, ['GOLDEN', 'one', 'deeper'], B, 'x')).toThrow("isn't a table");
  });

  it('snapshots the value, as JSON', () => {
    const into: Record<string, unknown> = {};
    const got = { list: [A] };
    record(into, ['T'], got, 'x');
    got.list.push(B);
    expect(into).toEqual({ T: { list: [A] } });
  });
});

// A golden of its own, in a scratch folder: the handle compares through the fixture.
const dir = mkdtempSync(join(tmpdir(), 'digest-goldens-'));
mkdirSync(join(dir, '__fixtures__'));
writeFileSync(join(dir, '__fixtures__', 'probe.digests.json'), layout({ GOLDEN: { a: A, b: B }, ONE: [1, A] }));
const golden = digestGoldens(pathToFileURL(join(dir, 'probe.golden.test.ts')).href, false);
writeFileSync(join(dir, '__fixtures__', 'default.digests.json'), layout({}));
const byDefault = digestGoldens(pathToFileURL(join(dir, 'default.golden.test.ts')).href);
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe('a golden test, through its handle', () => {
  it('names its tests after a table, checks its keys and compares each entry', () => {
    expect(Object.keys(golden.pinned<Record<string, string>>('GOLDEN') ?? {})).toEqual(['a', 'b']);
    golden.keys(['b', 'a'], 'GOLDEN');
    expect(() => golden.keys(['a'], 'GOLDEN')).toThrow();
    expect(() => golden.keys(['a', 'b', 'c'], 'GOLDEN')).toThrow();
    golden.check(A, 'GOLDEN', 'a');
    golden.check(B, 'GOLDEN', 'b');
    expect(() => golden.check(A, 'GOLDEN', 'b')).toThrow();
    golden.check([1, A], 'ONE');
    expect(golden.recording).toBe(false);
  });
});
