// The JSON goldens' record mode, one copy for every package: an equivalence test that reads a
// `__fixtures__` golden compares with it by default, and with TPG_RECORD_GOLDENS=1 plays the same
// cases on the current code and writes the golden instead (the README says when, and how).
//
// A test makes one handle per golden it records, at its top level:
//
//   const recorder = goldenRecorder(import.meta.url, './__fixtures__/x-goldens.json', { ids: all.map((c) => c.id), format: RUNS });
//   ...
//   const got = await play(c);
//   if (recorder.record(c.id, got)) return; // record mode: kept for the file, nothing compared
//   expect(firstDifference(fromGoldens(goldens, c.id)!, got)).toBeNull();
//
// and skips whatever else reads the golden while recording (`describe.skipIf(recording())`): the file
// is being rewritten, and the normal run after the recording checks it. Once every case has recorded,
// the file is written in its format, its `source` neutral (this repo, the test that recorded it and
// the commit) and its `recordedWith` the versions this run used. A case that failed, or a run that
// left cases out (`-t`, `.only`), writes nothing and says so.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, renameSync, rmdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, expect } from 'vitest';

/** Set to 1, the tests that own a golden write it from the current code instead of comparing with it. */
export const RECORD_ENV = 'TPG_RECORD_GOLDENS';

/** Whether this run records the goldens (TPG_RECORD_GOLDENS=1) rather than comparing with them. */
export const recording = (): boolean => process.env[RECORD_ENV] === '1';

/** Where a golden was recorded and with what: the two fields every recorded golden starts with. */
export interface Provenance {
  source: string;
  recordedWith: Record<string, string>;
}

/**
 * The source of a golden recorded here: `tpg-kit <the test that recorded it> @ <the commit>`, ` + uncommitted
 * changes` when the tree had some. The commit is its first ten characters: ten can't make the runs of digits
 * the D24 checks look for (17 and more; 12 in ui/widgets' map goldens), which a whole id now and then would.
 */
export const NEUTRAL_SOURCE = /^tpg-kit \S+ @ [0-9a-f]{10}( \+ uncommitted changes)?$/;

/** A golden's `source`: the neutral form a recording here writes (this repo, the test that recorded it, the commit). */
export function expectSource(source: unknown): void {
  expect(typeof source, "a golden's source").toBe('string');
  expect(source).toMatch(NEUTRAL_SOURCE);
}

/** A golden keyed by case without its provenance: what a test that reads its cases by key iterates. */
export function withoutMeta<T extends object>(golden: T): Omit<T, keyof Provenance> {
  const { source: _source, recordedWith: _recordedWith, ...cases } = golden as T & Partial<Provenance>;
  return cases;
}

/** How a golden file is laid out. */
export interface GoldenFormat {
  /**
   * The file, from each case's recording in the file's order, the provenance, and the committed file (for
   * what it keeps that no case records): an object, written as JSON with a one-space indent and a final
   * newline (every committed golden's form), or a string, written as it is.
   */
  build(recorded: [id: string, got: unknown][], provenance: Provenance, committed: unknown): unknown;
  /** The recordings a file holds, by case: what a file several tests record into keeps of the others'. */
  parse?(file: unknown): [id: string, got: unknown][];
}

/** A golden of cases by id: the provenance, then each case's recording under its id. */
export const BY_ID: GoldenFormat = {
  build: (recorded, provenance) => ({ ...provenance, ...Object.fromEntries(recorded) }),
  parse: (file) => Object.entries(withoutMeta(file as object)),
};

/**
 * A golden of groups of cases, `{ <group>: { <case id>: … } }` after the provenance (apps/cellery's): the
 * ids to record, a case's id in a group (`id`), and the format, the groups in the order given.
 */
export function inGroups(groups: Record<string, readonly string[]>): { ids: string[]; id: (group: string, id: string) => string; format: GoldenFormat } {
  const id = (group: string, caseId: string) => JSON.stringify([group, caseId]);
  return {
    ids: Object.entries(groups).flatMap(([g, ids]) => ids.map((c) => id(g, c))),
    id,
    format: {
      build: (recorded, provenance) => {
        const out: Record<string, Record<string, unknown>> = Object.fromEntries(Object.keys(groups).map((g) => [g, {}]));
        for (const [key, got] of recorded) {
          const [g, c] = JSON.parse(key) as [string, string];
          out[g][c] = got;
        }
        return { ...provenance, ...out };
      },
    },
  };
}

/** A golden recorded as one whole (`recordAll`): the provenance, then the recording's own fields. */
const WHOLE: GoldenFormat = {
  build: ([[, got]], provenance) => ({ ...provenance, ...withoutMeta(got as object) }),
};

export interface GoldenRecorderOptions {
  /** The cases this test records, in the file's order. Left out, the test records the file whole (`recordAll`). */
  ids?: readonly string[];
  /**
   * Every case of a file that several tests record into (each its own `ids`), in the file's order. A
   * recording keeps the other tests' cases as the file on disk holds them, so the tests can record in
   * any order, one at a time (a lock beside the file).
   */
  shared?: readonly string[];
  /** The file's layout: BY_ID unless given (RUNS, in equiv.test-utils.ts, for played cases). */
  format?: GoldenFormat;
  /** The npm packages `recordedWith` names: the committed file's when it names them, else vitest. */
  recordedWith?: readonly string[];
}

export interface GoldenRecorder {
  /** The golden's path. */
  readonly path: string;
  /** Record mode: keeps `got` as case `id`'s recording and returns true (nothing to compare). Otherwise false: compare. */
  record(id: string, got: unknown): boolean;
  /** `record` for a file recorded whole: `got` is the file without its provenance. */
  recordAll(got: object): boolean;
  /** Writes the file from what recorded (record mode only; goldenRecorder's afterAll calls it). Throws, writing nothing, if a case didn't record. */
  write(): void;
}

/** The golden at `path` (relative to the test, `import.meta.url`), recorded by this test in record mode, once its tests ran. */
export function goldenRecorder(testUrl: string, path: string, options: GoldenRecorderOptions = {}): GoldenRecorder {
  const golden = openGolden(testUrl, path, options);
  if (recording()) afterAll(() => golden.write());
  return golden;
}

/** goldenRecorder without the hook (its own tests call `write`). */
export function openGolden(testUrl: string, path: string, options: GoldenRecorderOptions = {}): GoldenRecorder {
  const test = fileURLToPath(testUrl);
  const file = resolve(dirname(test), path);
  const whole = !options.ids;
  const ids = options.ids ?? ['*'];
  const recorded = new Map<string, unknown>();
  const record = (id: string, got: unknown): boolean => {
    if (!recording()) return false;
    if (!ids.includes(id)) throw new Error(`${path}: "${id}" is not one of the cases this test records`);
    if (recorded.has(id)) throw new Error(`${path}: "${id}" recorded twice`);
    recorded.set(id, got);
    return true;
  };
  const write = () => {
    if (!recording()) throw new Error(`${path}: not recording (${RECORD_ENV} is not 1)`);
    const missing = ids.filter((id) => !recorded.has(id));
    if (missing.length)
      throw new Error(`${path} not written: ${missing.length} of ${ids.length} cases did not record (failed, or left out of the run), e.g. "${missing[0]}"`);
    if (!existsSync(file)) throw new Error(`${path}: no such golden (a new one starts as a committed {})`);
    const format = whole ? WHOLE : (options.format ?? BY_ID);
    withLock(options.shared ? `${file}.lock` : null, () => {
      const committed: unknown = JSON.parse(readFileSync(file, 'utf8'));
      let cases = ids.map((id) => [id, recorded.get(id)] as [string, unknown]);
      if (options.shared) {
        if (!format.parse) throw new Error(`${path}: a shared golden needs a format that can parse it`);
        const kept = new Map(format.parse(committed));
        for (const [id, got] of cases) kept.set(id, got);
        cases = options.shared.filter((id) => kept.has(id)).map((id) => [id, kept.get(id)]);
      }
      const out = format.build(cases, provenance(test, options.recordedWith, committed), committed);
      writeAtomically(file, typeof out === 'string' ? out : `${JSON.stringify(out, null, 1)}\n`);
    });
  };
  return { path: file, record, recordAll: (got) => record('*', got), write };
}

// ─── provenance ───

const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();

/** The source and recordedWith of a recording made by `test` now. */
function provenance(test: string, names: readonly string[] | undefined, committed: unknown): Provenance {
  const dir = dirname(test);
  let root: string;
  let commit: string;
  let changed: string[];
  try {
    root = git(dir, 'rev-parse', '--show-toplevel');
    commit = git(dir, 'rev-parse', 'HEAD').slice(0, 10);
    // what differs from the commit, but the goldens being written
    changed = git(root, 'status', '--porcelain', '--untracked-files=no')
      .split('\n')
      .filter((l) => l && !l.includes('__fixtures__/'));
  } catch (e) {
    throw new Error(`recording a golden needs a git checkout (its source names the commit): ${(e as Error).message}`);
  }
  const at = relative(root, test).split('\\').join('/');
  const source = `tpg-kit ${at} @ ${commit}${changed.length ? ' + uncommitted changes' : ''}`;
  const named = (committed as Partial<Provenance> | null)?.recordedWith;
  const list = names ?? (named && typeof named === 'object' ? Object.keys(named) : ['vitest']);
  return { source, recordedWith: Object.fromEntries(list.map((n) => [n, versionOf(dir, n)])) };
}

/**
 * The version of npm package `name` as a test in `dir` resolves it: the nearest node_modules that has it,
 * else pnpm's hoisted ones (node_modules/.pnpm/node_modules: jsdom, which vitest loads for a package
 * that doesn't list it).
 */
function versionOf(dir: string, name: string): string {
  for (const inside of [[], ['.pnpm', 'node_modules']])
    for (let d = dir; ; d = dirname(d)) {
      const pkg = join(d, 'node_modules', ...inside, name, 'package.json');
      if (existsSync(pkg)) return (JSON.parse(readFileSync(pkg, 'utf8')) as { version: string }).version;
      if (dirname(d) === d) break;
    }
  throw new Error(`recordedWith: no ${name} in any node_modules above ${dir}`);
}

// ─── writing ───

const sleep = (ms: number) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

/** Runs `fn` holding `lock` (a folder made beside the file; none: no lock). */
function withLock(lock: string | null, fn: () => void): void {
  if (!lock) {
    fn();
    return;
  }
  const until = Date.now() + 120_000;
  for (;;) {
    try {
      mkdirSync(lock);
      break;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
      if (Date.now() > until) throw new Error(`${lock} is still there after two minutes: remove it if no recording is running`);
      sleep(50);
    }
  }
  try {
    fn();
  } finally {
    rmdirSync(lock);
  }
}

/** Writes `text` to `file` whole, so a test reading it at the same time never sees half of it. */
function writeAtomically(file: string, text: string): void {
  const temp = `${file}.recording`;
  writeFileSync(temp, text);
  try {
    renameSync(temp, file);
  } catch {
    // Windows refuses the rename while another process has the file open: write it in place
    writeFileSync(file, text);
    rmSync(temp, { force: true });
  }
}

// ─── what a DOM recording depends on ───

/**
 * The npm packages a DOM golden names in `recordedWith`: Solid, its DOM runtime and compiler, jsdom
 * and vitest. Pass it to `goldenRecorder` as `recordedWith`; a golden whose cases render in a router
 * takes RECORDED_WITH_ROUTER.
 */
export const RECORDED_WITH = ['solid-js', 'jsdom', '@solidjs/vite-plugin', 'vitest', '@solidjs/web'] as const;
export const RECORDED_WITH_ROUTER = [...RECORDED_WITH, '@solidjs/router'] as const;

/**
 * The versions the catalog (pnpm-workspace.yaml) has them at. A test that owns a golden expects the
 * golden's `recordedWith` to equal these, so a bump of any of them fails until the golden is
 * recorded again and its diff read.
 */
export const RECORDED_VERSIONS = {
  'solid-js': '2.0.4',
  jsdom: '31.0.1',
  '@solidjs/vite-plugin': '3.0.1',
  vitest: '5.1.2',
  '@solidjs/web': '2.0.4',
} as const;
export const RECORDED_VERSIONS_WITH_ROUTER = { ...RECORDED_VERSIONS, '@solidjs/router': '2.0.1' } as const;
