// The digest goldens: what a *.golden.test.ts pins, in a JSON fixture beside it, and the
// record mode that writes that fixture from the current code (README.md, "Digest goldens").
//
// x.golden.test.ts keeps its tables in __fixtures__/x.digests.json, one top-level key per table
// (PINNED, GOLDEN, …). The test compares through `check` (a value against a table, or against one
// entry of it) and `keys` (the entries a table has), and reads a table with `pinned` only to name
// its tests after one. Off, once every test of the file has passed, every value the fixture holds
// must have been compared: an entry no test reaches fails the file.
//
// With TPG_RECORD_GOLDENS=1 nothing is compared. `check` keeps what it is given, and once every test
// of the file has passed the fixture is written from those values alone, keys sorted. A run where a
// test failed or didn't run (a name filter, a skip) writes nothing and fails, so it never leaves half
// a fixture behind.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, expect, type RunnerTask, type RunnerTestSuite } from 'vitest';

/** The record mode's switch (the JSON goldens' too). */
export const RECORD_ENV = 'TPG_RECORD_GOLDENS';

/** Keys from the fixture's top level down: a table, then an entry of it, and so on. */
export type Path = readonly string[];

/** x.golden.test.ts → __fixtures__/x.digests.json, beside it. */
export function digestsFile(testFile: string): string {
  const m = /^(.+)\.golden\.test\.ts$/.exec(basename(testFile));
  if (!m) throw new Error(`${basename(testFile)}: a digest golden's test is a *.golden.test.ts`);
  return join(dirname(testFile), '__fixtures__', `${m[1]}.digests.json`);
}

/** The fixture's bytes: keys sorted at every depth, arrays as they are, two spaces, one newline at the end. */
export function layout(value: unknown): string {
  return `${JSON.stringify(sortKeys(value), null, 2)}\n`;
}

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (isTable(value)) {
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((k) => [k, sortKeys(value[k])]),
    );
  }
  return value;
}

function isTable(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** The value at `path` (an array's entries by index), or undefined. */
export function at(root: unknown, path: Path): unknown {
  let v = root;
  for (const k of path) {
    if (v === null || typeof v !== 'object' || !Object.hasOwn(v, k)) return undefined;
    v = (v as Record<string, unknown>)[k];
  }
  return v;
}

/** The values under `root` that no checked path reaches (a path reaches itself and everything below it). */
export function uncovered(root: unknown, checked: readonly Path[]): string[] {
  const out: string[] = [];
  const reached = (path: Path) => checked.some((c) => c.length <= path.length && c.every((k, i) => k === path[i]));
  const walk = (v: unknown, path: string[]) => {
    if (reached(path)) return;
    if (v !== null && typeof v === 'object' && Object.keys(v).length > 0) {
      for (const k of Object.keys(v)) walk((v as Record<string, unknown>)[k], [...path, k]);
    } else out.push(path.join(' › '));
  };
  if (isTable(root)) for (const k of Object.keys(root)) walk(root[k], [k]);
  return out;
}

/** Fails unless `got` equals the value the fixture holds at `path`. */
export function compare(pinned: unknown, path: Path, got: unknown, label: string): void {
  const want = at(pinned, path);
  if (want === undefined) throw new Error(`${label}: the fixture has no value here`);
  expect(got, label).toEqual(want);
}

/**
 * Puts `got` at `path` in `into`. A path recorded twice must get the same value both times: a table
 * merges entry by entry, anything else must be equal (two tests pinned to one value, say).
 */
export function record(into: Record<string, unknown>, path: Path, got: unknown, label: string): void {
  if (got === undefined) return;
  const value: unknown = JSON.parse(JSON.stringify(got));
  let parent = into;
  for (const k of path.slice(0, -1)) {
    const next = parent[k];
    if (next === undefined) parent[k] = {};
    else if (!isTable(next)) throw new Error(`${label}: recorded inside a value that isn't a table`);
    parent = parent[k] as Record<string, unknown>;
  }
  const last = path[path.length - 1];
  const prev = parent[last];
  if (prev === undefined) parent[last] = value;
  else if (isTable(prev) && isTable(value)) for (const k of Object.keys(value)) record(prev, [k], value[k], `${label} › ${k}`);
  else if (layout(prev) !== layout(value)) throw new Error(`${label}: recorded twice, with different values`);
}

/** Whether this run records: only when the switch is exactly `1`, so anything else compares. */
export function recordingFrom(env: Readonly<Record<string, string | undefined>>): boolean {
  return env[RECORD_ENV] === '1';
}

/** Whether a file's run may be recorded: it had tests, and every one of them ran and passed. */
export function allPassed(tests: readonly Pick<RunnerTask, 'result'>[]): boolean {
  return tests.length > 0 && tests.every((t) => t.result?.state === 'pass');
}

/** The tests under `suite`: at a file's top level, every test of the file. */
function testsOf(suite: Readonly<RunnerTestSuite>): RunnerTask[] {
  const out: RunnerTask[] = [];
  const walk = (task: RunnerTask) => {
    if (task.type === 'test') out.push(task);
    else for (const t of task.tasks) walk(t);
  };
  walk(suite as RunnerTestSuite);
  return out;
}

export interface DigestGoldens {
  /** True with TPG_RECORD_GOLDENS=1: `check` records, `keys` compares nothing. */
  readonly recording: boolean;
  /** The committed value at `path` (undefined where there is none), to name tests after a table's keys. */
  pinned<T>(...path: string[]): T | undefined;
  /** `got` must equal the fixture's value at `path` (toEqual). Recording: `got` becomes that value. */
  check(got: unknown, ...path: string[]): void;
  /** The table at `path` has exactly these keys, in any order. Recording: nothing to compare. */
  keys(keys: Iterable<string>, ...path: string[]): void;
}

/**
 * The digest golden of the test file at `testUrl` (pass `import.meta.url`). Call it once, at the
 * file's top level: it registers the afterAll that checks every value was compared, or that writes
 * the fixture, once every test of the file has passed. `recording` is for the helper's own tests.
 */
export function digestGoldens(testUrl: string, recording = recordingFrom(process.env)): DigestGoldens {
  const file = digestsFile(fileURLToPath(testUrl));
  const name = `__fixtures__/${basename(file)}`;
  const label = (path: Path) => `${name}: ${path.join(' › ')}`;
  if (!recording && !existsSync(file)) throw new Error(`${name} is missing: record it with ${RECORD_ENV}=1`);
  const committed: unknown = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
  const checked: Path[] = [];
  const recorded: Record<string, unknown> = {};

  // Since vitest 4.1 a suite hook gets its fixtures first and the suite second, and vitest reads the
  // first parameter's source: it has to be an object pattern, so this one asks for no fixtures.
  // biome-ignore lint/correctness/noEmptyPattern: vitest parses this pattern for the fixtures it names
  afterAll(({}, suite) => {
    const passed = allPassed(testsOf(suite));
    if (recording) {
      if (!passed) throw new Error(`${name}: not recorded, as not every test of the file ran and passed`);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, layout(recorded));
    } else if (passed) {
      const missed = uncovered(committed, checked);
      if (missed.length > 0) throw new Error(`${name}: no test compares ${missed.join(', ')}`);
    }
  });

  return {
    recording,
    pinned: <T>(...path: string[]) => at(committed, path) as T | undefined,
    check(got, ...path) {
      if (path.length === 0) throw new Error(`${name}: check needs a table's name`);
      checked.push(path);
      if (recording) record(recorded, path, got, label(path));
      else compare(committed, path, got, label(path));
    },
    keys(keys, ...path) {
      if (recording) return;
      const table = at(committed, path);
      if (!isTable(table)) throw new Error(`${label(path)}: the fixture has no table here`);
      expect([...keys].sort(), label(path)).toEqual(Object.keys(table).sort());
    },
  };
}
