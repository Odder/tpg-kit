// The datasets cases, over each backend: saved datasets (store.ts), the old editor's files
// (legacy.ts), the pickers' list and recents (dataset-sources.ts), uploads kept in localStorage and
// CSV files read whole or streamed (csv-file.ts), and a saved sheet-linked dataset refreshed with the
// editor closed (sheet-refresh.ts). Each case records every result and console line, then
// everything stored. golden.test-utils.ts says how the digests were taken.
//
// Names are synthetic (player-a …), coordinates come from a seeded generator, and the sheet link
// is a made-up id.

import type { Dataset, DatasetMeta, ParsedImport, PlayerLink, Roles, SheetSource, Working } from '@tpg-kit/import';
import type { Point } from '@tpg-kit/geo';
import { type Backend, canon, capturingConsole, clearPlatform, dumpPlatform, installPlatform, outcome, rng, seeded } from '../golden.test-utils';

/** The modules a case drives: @tpg-kit/browser's and @tpg-kit/import's, or a reference implementation's. */
export interface DatasetModules {
  store: {
    DATASET_INDEX_KEY: string;
    newDatasetId(): string;
    loadIndex(): DatasetMeta[];
    metaOf(ds: Dataset, placed: number): DatasetMeta;
    upsertMeta(meta: DatasetMeta): DatasetMeta[];
    removeMeta(id: string): DatasetMeta[];
    saveDataset(ds: Dataset, placed: number, positions?: { lat: ArrayLike<number>; lng: ArrayLike<number> }): Promise<boolean>;
    loadDataset(id: string): Promise<{ ds: Dataset; lat?: Float64Array; lng?: Float64Array } | null>;
    deleteDatasetContent(id: string): Promise<void>;
    datasetFromPoints(name: string, points: Point[]): Dataset;
  };
  legacy: {
    LEGACY_FILES_KEY: string;
    loadLegacyFiles(): unknown[];
    parseLegacyBundle(text: string): unknown[] | null;
    // biome-ignore lint/suspicious/noExplicitAny: both sides' LegacyFile, structurally
    recordCopy(file: any, datasetId: string): void;
    // biome-ignore lint/suspicious/noExplicitAny: both sides' LegacyFile, structurally
    datasetFromLegacy(file: any): Dataset;
    // biome-ignore lint/suspicious/noExplicitAny: both sides' LegacyFile, structurally
    legacyStatuses(files: any[], index: DatasetMeta[]): unknown[];
    datasetIdForLegacy(oldId: string): string | undefined;
    migrateLegacyFiles(): Promise<{ files: number; points: number }>;
  };
  sources: {
    EDITOR_FILES_KEY: string;
    loadEditorFiles(): unknown[];
    resolveEditorFileId(id: string): string;
    loadDatasetRecents(): unknown[];
    pushDatasetRecent(entry: { kind: 'player' | 'community' | 'file'; id: string; name: string }): unknown[];
  };
  csv: {
    parseCSVFromFile(file: File, options?: { defaultTitle?: boolean; defaultRadius?: number }): Promise<{ points: Point[]; isLargeFile: boolean }>;
    saveToStorage(key: string, content: string, filename?: string | null): boolean;
    loadFromStorage(key: string): unknown;
  };
  /** Installs the CSV bytes parser: setCsvBytesParser, or a stub WASM module's controller. */
  installBytes(parser: BytesParser | null): void;
  /** refreshSavedFromSheet, called the way a case asks: handed a fetch, or reading the global one. */
  refresh(id: string, fetchArg?: (url: string, init?: unknown) => Promise<unknown>): Promise<string>;
  /** What linking a sheet takes (@tpg-kit/import's, or a reference implementation's). */
  sheet: {
    parseImport(text: string, filename?: string): ParsedImport;
    newSheetSource(url: string): SheetSource;
    openWorking(ds: Dataset, lat?: ArrayLike<number>, lng?: ArrayLike<number>): Working;
    mergeSheet(w: Working, parsed: ParsedImport, sheet: SheetSource): unknown;
    prepareRefresh(text: string, oldHeaders: string[], oldRoles: Roles): ParsedImport;
    placedCount(w: Working): number;
  };
}

/** A fresh copy of every module, imported after the platform is installed. */
export type LoadDatasets = () => Promise<DatasetModules>;

export interface BytesParser {
  isReady(): boolean;
  parseBytes(file: File, defaultRadius?: number): Promise<Point[]>;
}

export const DATASET_BACKENDS: Backend[] = ['idb', 'local', 'memory'];
export const STORE_SEEDS = [3101, 3203, 3307, 3409, 3511, 3613];
export const LEGACY_SEEDS = [4101, 4203, 4307, 4409, 4511];
export const CSV_SEEDS = [5101, 5203, 5307, 5409, 5511, 5613, 5717, 5819];
export const REFRESH_SEEDS = [6101, 6203, 6307, 6409, 6511, 6613, 6717];

const SHEET_URL = 'https://docs.google.com/spreadsheets/d/abcdef/edit#gid=1';

function word(r: () => number): string {
  const parts = ['Place', 'Spot', 'Café', 'Ström', 'Quay', 'Hill', 'Ø', 'Tower', '東京', 'a, "quoted" one', ''];
  return `${parts[Math.floor(r() * parts.length)]} ${Math.floor(r() * 99)}`.trim();
}
const coord = (r: () => number, span: number) => (r() * 2 - 1) * span;

/** A dataset made directly (not through the importer), so the store is all that's being measured. */
function makeDataset(r: () => number, id: string, rows: number): Dataset {
  const headers = ['name', 'lat', 'lng', 'note'];
  const cols: string[][] = [[], [], [], []];
  for (let i = 0; i < rows; i++) {
    cols[0].push(word(r));
    const empty = r() < 0.1;
    cols[1].push(empty ? '' : coord(r, 90).toFixed(Math.floor(r() * 8)));
    cols[2].push(empty ? '' : coord(r, 180).toFixed(Math.floor(r() * 8)));
    // one cell in forty holds the column separator itself (U+001F): the stored column splits there
    cols[3].push(r() < 0.025 ? 'before\u001fafter' : r() < 0.3 ? word(r) : '');
  }
  const ds: Dataset = {
    id,
    name: `Dataset ${word(r)}`,
    headers,
    cols,
    roles: { lat: 1, lng: 2, coord: null, name: 0 },
    createdAt: 1_600_000_000_000 + Math.floor(r() * 1e9),
    modifiedAt: 1_650_000_000_000 + Math.floor(r() * 1e9),
  };
  if (r() < 0.4) {
    const link: PlayerLink = { playerId: 'tracker:player-a', playerName: 'player-a', syncedAt: 1_660_000_000_000, hidden: ['1.00000,2.00000'] };
    ds.link = link;
  }
  if (r() < 0.4) {
    const sheet: SheetSource = { url: SHEET_URL, readAt: 1_670_000_000_000, hidden: [], base: { headers: ['name'], rows: { '1.00000,2.00000': ['x'] } } };
    ds.sheet = sheet;
  }
  return ds;
}

function positions(r: () => number, rows: number) {
  // now and then the wrong length, which loadDataset refuses to trust
  const n = r() < 0.15 ? rows + 1 : rows;
  return { lat: Array.from({ length: n }, () => coord(r, 90)), lng: Array.from({ length: n }, () => coord(r, 180)) };
}

function points(r: () => number, n: number): Point[] {
  return Array.from({ length: n }, () => {
    const p: Point = { lat: coord(r, 90), lng: coord(r, 180), radius: r() < 0.5 ? 10 : Math.floor(r() * 50) };
    if (r() < 0.7) p.description = word(r);
    if (r() < 0.4) p.metadata = { photo: `p${Math.floor(r() * 9)}.jpg`, year: 2000 + Math.floor(r() * 20) };
    return p;
  });
}

/**
 * Load the module graph once before the seeded window: a dependency that vi.resetModules never resets
 * (bignumber.js, deep in @tpg-kit/geo's graph) draws a Math.random() when it is first loaded, which
 * would otherwise shift the dataset ids of whichever case loads it first.
 */
async function warm(load: LoadDatasets): Promise<void> {
  await load();
}

async function finish(lines: string[], p: Awaited<ReturnType<typeof installPlatform>>): Promise<string> {
  lines.push(await dumpPlatform(p));
  return lines.join('\n');
}

const refusedSoFar: Record<string, number> = {};

/** Every write the cases' quotas have refused so far, by kind. The tests check that each kind fired. */
export const refusals = (): Record<string, number> => ({ ...refusedSoFar });

type Refusal = [kind: string, matches: (key: string) => boolean, refuse: (nth: number) => boolean];

/**
 * A localStorage quota that refuses chosen writes by count, as a full one does: the nth write a
 * kind matches is refused when refuse(n) says so. Fixtures are laid into the map directly, so only
 * the code under test's writes count. `refused` is this case's tally, written into its text.
 */
function refusing(rules: Refusal[]) {
  const seen: Record<string, number> = {};
  const refused: Record<string, number> = {};
  const failIf = (key: string) => {
    for (const [kind, matches, refuse] of rules) {
      if (!matches(key)) continue;
      seen[kind] = (seen[kind] ?? 0) + 1;
      if (!refuse(seen[kind])) return false;
      refused[kind] = (refused[kind] ?? 0) + 1;
      refusedSoFar[kind] = (refusedSoFar[kind] ?? 0) + 1;
      return true;
    }
    return false;
  };
  return { failIf, refused };
}

/**
 * Saving, loading, listing and deleting datasets, with a save torn by edits made while it runs. The
 * quota refuses every second dataset write (in the localStorage fallback: saveDataset answers false
 * and leaves the index alone) and every third index write.
 */
export async function storeCase(load: LoadDatasets, backend: Backend, seed: number, big = false): Promise<string> {
  const quota = refusing([
    ['store dataset', (k) => k.startsWith('tpg_dataset:'), (n) => n % 2 === 0],
    ['store index', (k) => k === 'tpg_datasets_index', (n) => n % 3 === 0],
  ]);
  const p = installPlatform(backend, quota.failIf);
  try {
    await warm(load);
    return await seeded(seed, 7, async () => {
      const { value: lines, log } = await capturingConsole(async () => {
        const m = await load();
        const r = rng(seed);
        const lines: string[] = [`key ${m.store.DATASET_INDEX_KEY}`, `index ${canon(m.store.loadIndex())}`];
        const sets: Dataset[] = [];
        for (let i = 0; i < 4; i++) {
          const rows = i === 0 ? 0 : i === 1 && big ? 20_001 : 1 + Math.floor(r() * 30);
          sets.push(makeDataset(r, m.store.newDatasetId(), rows));
        }
        sets.push(m.store.datasetFromPoints(`From points ${word(r)}`, points(r, 1 + Math.floor(r() * 8))));
        for (const ds of sets) {
          const rows = ds.cols[0]?.length ?? 0;
          const pos = r() < 0.6 ? positions(r, rows) : undefined;
          const placed = Math.floor(r() * (rows + 1));
          lines.push(`save ${ds.id} -> ${await outcome(m.store.saveDataset(ds, placed, pos))}`);
          lines.push(`meta ${canon(m.store.metaOf(ds, placed))}`);
        }
        lines.push(`index ${canon(m.store.loadIndex())}`);
        for (const ds of sets) lines.push(`load ${ds.id} -> ${await outcome(m.store.loadDataset(ds.id))}`);
        lines.push(`load missing -> ${await outcome(m.store.loadDataset('missing'))}`);

        // a save is a snapshot: edits made while it runs don't reach the stored table
        const torn = sets[sets.length - 1];
        const pending = m.store.saveDataset(torn, 1);
        torn.cols[0][0] = 'edited while saving';
        for (const c of torn.cols) c.pop();
        torn.name = 'renamed while saving';
        lines.push(`torn save -> ${await outcome(pending)}`);
        lines.push(`torn load -> ${await outcome(m.store.loadDataset(torn.id))}`);

        // index edits, newest first, and deleting
        const first = sets[1];
        lines.push(`upsert ${canon(m.store.upsertMeta({ ...m.store.metaOf(first, 3), name: 'again' }))}`);
        lines.push(`remove ${canon(m.store.removeMeta(sets[2].id))}`);
        lines.push(`remove missing ${canon(m.store.removeMeta('missing'))}`);
        lines.push(`delete ${await outcome(m.store.deleteDatasetContent(sets[2].id))}`);
        lines.push(`load deleted -> ${await outcome(m.store.loadDataset(sets[2].id))}`);
        return lines;
      });
      lines.push(`console ${canon(log)}`);
      lines.push(`refused ${canon(quota.refused)}`);
      return finish(lines, p);
    });
  } finally {
    clearPlatform();
  }
}

function legacyFile(r: () => number, id: string): unknown {
  const kind = Math.floor(r() * 10);
  if (kind === 0) return { name: 'no id', points: [] };
  if (kind === 1) return { id, name: 'points not a list', points: {} };
  if (kind === 2) return null;
  const f: Record<string, unknown> = { id, name: `Old file ${word(r)}`, points: points(r, Math.floor(r() * 6)) };
  if (r() < 0.7) f.createdAt = 1_500_000_000_000 + Math.floor(r() * 1e9);
  if (r() < 0.7) f.modifiedAt = 1_550_000_000_000 + Math.floor(r() * 1e9);
  return f;
}

/**
 * The old editor's files: reading them, pasted bundles, copy records and the once-per-load migration.
 * The quota refuses every second dataset write (in the localStorage fallback: the copy fails, so the
 * migration doesn't mark the files seen and tries again at the next load) and the first copy record.
 */
export async function legacyCase(load: LoadDatasets, backend: Backend, seed: number): Promise<string> {
  const quota = refusing([
    ['legacy dataset', (k) => k.startsWith('tpg_dataset:'), (n) => n % 2 === 0],
    ['legacy copy', (k) => k === 'tpg_datasets_legacy', (n) => n === 1],
  ]);
  const p = installPlatform(backend, quota.failIf);
  try {
    await warm(load);
    return await seeded(seed, 11, async () => {
      const r = rng(seed);
      const files = Array.from({ length: 2 + Math.floor(r() * 5) }, (_, i) => legacyFile(r, `old-${i}`));
      const raw = JSON.stringify(files);
      p.storage?.map.set('tpg_editor_files', raw);
      if (r() < 0.3) p.storage?.map.set('tpg_datasets_legacy', '{not json');

      const { value: lines, log } = await capturingConsole(async () => {
        let m = await load();
        const lines: string[] = [`key ${m.legacy.LEGACY_FILES_KEY}`, `files ${canon(m.legacy.loadLegacyFiles())}`];
        const bundles = [
          raw,
          JSON.stringify(raw),
          `  ${raw}  `,
          '[]',
          '[1,2]',
          'name,lat,lng',
          JSON.stringify({ type: 'FeatureCollection', features: [] }),
          JSON.stringify([{ id: 'x', name: 'y', points: [] }]),
          '"[broken',
          '',
        ];
        for (const b of bundles) lines.push(`bundle ${JSON.stringify(b.slice(0, 40))} -> ${canon(m.legacy.parseLegacyBundle(b))}`);
        const valid = m.legacy.loadLegacyFiles() as Array<{ id: string; modifiedAt?: number }>;
        lines.push(`statuses before ${canon(m.legacy.legacyStatuses(valid, m.store.loadIndex()))}`);
        const a = m.legacy.migrateLegacyFiles();
        const b = m.legacy.migrateLegacyFiles();
        lines.push(`same promise ${a === b}`);
        lines.push(`migrate -> ${await outcome(a)}`);
        lines.push(`statuses after ${canon(m.legacy.legacyStatuses(valid, m.store.loadIndex()))}`);
        for (const f of valid) lines.push(`copy of ${f.id} -> ${canon(m.legacy.datasetIdForLegacy(f.id))}`);
        lines.push(`copy of missing -> ${canon(m.legacy.datasetIdForLegacy('missing'))}`);
        if (valid[0]) {
          lines.push(`from legacy ${canon(m.legacy.datasetFromLegacy(valid[0]))}`);
          lines.push(`changed ${canon(m.legacy.legacyStatuses([{ ...valid[0], modifiedAt: (valid[0].modifiedAt ?? 0) + 1 }], m.store.loadIndex()))}`);
          m.store.removeMeta(m.legacy.datasetIdForLegacy(valid[0].id) ?? '');
          lines.push(`copy deleted ${canon(m.legacy.legacyStatuses(valid, m.store.loadIndex()))}`);
          m.legacy.recordCopy(valid[0], 'hand-made');
          lines.push(`recorded ${canon(m.legacy.datasetIdForLegacy(valid[0].id))}`);
        }

        // the next page load: nothing new, so nothing to parse
        m = await load();
        lines.push(`reload migrate -> ${await outcome(m.legacy.migrateLegacyFiles())}`);
        // a file the old editor made since (the stored text changes length)
        p.storage?.map.set('tpg_editor_files', JSON.stringify([...files, legacyFile(r, 'old-new')]));
        m = await load();
        lines.push(`after new file -> ${await outcome(m.legacy.migrateLegacyFiles())}`);
        lines.push(`index ${canon(m.store.loadIndex())}`);
        return lines;
      });
      lines.push(`console ${canon(log)}`);
      lines.push(`refused ${canon(quota.refused)}`);
      return finish(lines, p);
    });
  } finally {
    clearPlatform();
  }
}

/**
 * The pickers' dataset list, old editor ids mapped to their copies, and the cross-picker recents. The
 * quota refuses every fourth recents write (pushDatasetRecent still answers the list it meant to keep).
 */
export async function sourcesCase(load: LoadDatasets, backend: Backend, seed: number): Promise<string> {
  const quota = refusing([['recents', (k) => k === 'tpg_recent_datasets', (n) => n % 4 === 0]]);
  const p = installPlatform(backend, quota.failIf);
  try {
    await warm(load);
    return await seeded(seed, 13, async () => {
      const r = rng(seed);
      if (r() < 0.3) p.storage?.map.set('tpg_recent_datasets', 'not json');
      const m = await load();
      const lines: string[] = [`key ${m.sources.EDITOR_FILES_KEY}`, `files ${canon(m.sources.loadEditorFiles())}`];
      const ids: string[] = [];
      for (let i = 0; i < 3; i++) {
        const ds = makeDataset(r, m.store.newDatasetId(), 1 + Math.floor(r() * 5));
        ids.push(ds.id);
        await m.store.saveDataset(ds, Math.floor(r() * 5));
      }
      m.legacy.recordCopy({ id: 'old-1', name: 'old', points: [{ lat: 1, lng: 2 }], modifiedAt: 5 }, ids[0]);
      lines.push(`files ${canon(m.sources.loadEditorFiles())}`);
      for (const id of [...ids, 'old-1', 'old-2', '']) lines.push(`resolve ${JSON.stringify(id)} -> ${m.sources.resolveEditorFileId(id)}`);
      lines.push(`recents ${canon(m.sources.loadDatasetRecents())}`);
      const kinds = ['player', 'community', 'file'] as const;
      for (let i = 0; i < 12; i++) {
        const kind = kinds[Math.floor(r() * 3)];
        const id = `${kind}-${Math.floor(r() * 5)}`;
        lines.push(`push ${kind} ${id} -> ${canon(m.sources.pushDatasetRecent({ kind, id, name: `Name ${id}` }))}`);
      }
      lines.push(`recents ${canon(m.sources.loadDatasetRecents())}`);
      lines.push(`refused ${canon(quota.refused)}`);
      return finish(lines, p);
    });
  } finally {
    clearPlatform();
  }
}

function csvText(r: () => number): string {
  const lines: string[] = [];
  const header = r() < 0.6;
  const swap = r() < 0.3;
  const nl = r() < 0.2 ? '\r\n' : '\n';
  if (header) lines.push(swap ? 'longitude,latitude,name' : 'name,lat,lng,radius');
  const n = Math.floor(r() * 60);
  for (let i = 0; i < n; i++) {
    const roll = r();
    if (roll < 0.05) lines.push('');
    else if (roll < 0.08) lines.push('# a comment');
    else if (roll < 0.1) lines.push('not,a,number');
    else if (roll < 0.12) lines.push('95.5,200.25,out of range');
    else {
      const lat = coord(r, 90).toFixed(Math.floor(r() * 7));
      const lng = coord(r, 180).toFixed(Math.floor(r() * 7));
      lines.push(swap ? `${lng},${lat},"${word(r)}"` : `${word(r).replace(/[",]/g, '')},${lat},${lng},${Math.floor(r() * 30)}`);
    }
  }
  return lines.join(nl);
}

/** A File-shaped object that says it's bigger than it is, so the streaming path reads a small text. */
function bigFile(text: string, name: string, r: () => number): File {
  const bytes = new TextEncoder().encode(text);
  const chunks: Uint8Array[] = [];
  for (let at = 0; at < bytes.length; ) {
    const size = 1 + Math.floor(r() * 64);
    chunks.push(bytes.subarray(at, at + size));
    at += size;
  }
  return {
    name,
    size: 25 * 1024 * 1024,
    stream: () =>
      new ReadableStream<Uint8Array>({
        start(c) {
          for (const ch of chunks) c.enqueue(ch);
          c.close();
        },
      }),
    text: async () => text,
  } as unknown as File;
}

/** Uploads kept in localStorage, and CSV files read whole, streamed, or handed to the byte parser. */
export async function csvCase(load: LoadDatasets, backend: Backend, seed: number): Promise<string> {
  const p = installPlatform(backend, (k) => k === 'tpg_csv_full');
  try {
    await warm(load);
    return await seeded(seed, 17, async () => {
      const r = rng(seed);
      p.storage?.setItem('tpg_csv_bad', '{broken');
      const { value: lines, log } = await capturingConsole(async () => {
        const m = await load();
        const lines: string[] = [];
        for (const key of ['upload', 'full', 'other']) {
          const content = csvText(r);
          lines.push(`save ${key} -> ${m.csv.saveToStorage(key, content, r() < 0.5 ? `${key}.csv` : undefined)}`);
        }
        for (const key of ['upload', 'full', 'bad', 'missing']) lines.push(`load ${key} -> ${canon(m.csv.loadFromStorage(key))}`);

        const calls: string[] = [];
        const modes = ['none', 'not ready', 'ready', 'throws'] as const;
        for (let i = 0; i < 6; i++) {
          const text = csvText(r);
          const mode = modes[Math.floor(r() * modes.length)];
          m.installBytes(
            mode === 'none'
              ? null
              : {
                  isReady: () => mode !== 'not ready',
                  parseBytes: async (file, radius) => {
                    calls.push(`parseBytes ${file.name} ${canon(radius)}`);
                    if (mode === 'throws') throw new Error('WASM parse blew up');
                    return [{ lat: 1, lng: 2, radius: radius ?? 10 }];
                  },
                },
          );
          const options = r() < 0.5 ? undefined : { defaultRadius: Math.floor(r() * 40), defaultTitle: r() < 0.5 };
          const small = new File([text], `small-${i}.csv`);
          lines.push(`small ${mode} -> ${await outcome(m.csv.parseCSVFromFile(small, options))}`);
          lines.push(`big ${mode} -> ${await outcome(m.csv.parseCSVFromFile(bigFile(text, `big-${i}.csv`, r), options))}`);
        }
        m.installBytes(null);
        lines.push(`byte parser calls ${canon(calls)}`);
        return lines;
      });
      lines.push(`console ${canon(log)}`);
      return finish(lines, p);
    });
  } finally {
    clearPlatform();
  }
}

function sheetCsv(r: () => number, rows: number): { header: string; rows: string[] } {
  return {
    header: 'Name,Country,Lat,Lng',
    rows: Array.from(
      { length: rows },
      () => `${word(r).replace(/[",]/g, '')},Land ${Math.floor(r() * 9)},${coord(r, 80).toFixed(4)},${coord(r, 170).toFixed(4)}`,
    ),
  };
}

type Answer = { status?: number; type?: string; body?: string; throws?: boolean };

/** A saved sheet-linked dataset refreshed from what the sheet says now, or from an error. */
export async function refreshCase(load: LoadDatasets, backend: Backend, seed: number, how: 'global' | 'param'): Promise<string> {
  const p = installPlatform(backend);
  const g = globalThis as { fetch?: unknown };
  const savedFetch = g.fetch;
  try {
    await warm(load);
    return await seeded(seed, 19, async () => {
      const r = rng(seed);
      const m = await load();
      const lines: string[] = [];
      const calls: string[] = [];
      const fetcher = (answer: Answer) => async (url: string, init?: unknown) => {
        calls.push(`${url} ${canon(init)}`);
        if (answer.throws) throw new TypeError('Failed to fetch');
        return new Response(answer.body ?? '', {
          status: answer.status ?? 200,
          headers: { 'content-type': answer.type ?? 'text/csv; charset=utf-8' },
        });
      };
      const run = async (id: string, answer: Answer) => {
        const f = fetcher(answer);
        if (how === 'global') {
          g.fetch = f;
          return m.refresh(id);
        }
        g.fetch = () => Promise.reject(new Error('the global fetch was used'));
        return m.refresh(id, f);
      };

      const sheet = sheetCsv(r, 3 + Math.floor(r() * 6));
      const csv = [sheet.header, ...sheet.rows].join('\n');
      const parsed = m.sheet.parseImport(csv);
      const ds: Dataset = {
        id: 'sheet1',
        name: 'Pictures',
        headers: parsed.headers,
        cols: parsed.cols,
        roles: parsed.roles,
        createdAt: 1,
        modifiedAt: 1,
        sheet: m.sheet.newSheetSource(SHEET_URL),
      };
      const w = m.sheet.openWorking(ds);
      m.sheet.mergeSheet(w, m.sheet.prepareRefresh(csv, w.ds.headers, w.ds.roles), w.ds.sheet as SheetSource);
      w.ds.modifiedAt = 1;
      await m.store.saveDataset(w.ds, m.sheet.placedCount(w), { lat: w.lat, lng: w.lng });
      const plain = m.sheet.parseImport('Name,Lat,Lng\nA,1,1');
      await m.store.saveDataset({ id: 'plain', name: 'Plain', headers: plain.headers, cols: plain.cols, roles: plain.roles, createdAt: 1, modifiedAt: 1 }, 1);

      // the sheet as it is now: some rows edited, dropped, added, reordered
      let now = [...sheet.rows];
      for (let step = 0; step < 6; step++) {
        const roll = r();
        if (roll < 0.25 && now.length) now.splice(Math.floor(r() * now.length), 1);
        else if (roll < 0.5) now.push(...sheetCsv(r, 1 + Math.floor(r() * 2)).rows);
        else if (roll < 0.7 && now.length) {
          const i = Math.floor(r() * now.length);
          now[i] = now[i].replace(/^[^,]*/, `Renamed ${step}`);
        } else if (roll < 0.8) now = now.reverse();
        const answers: Answer[] = [{ body: [sheet.header, ...now].join('\n') }];
        if (r() < 0.3)
          answers.push(
            [
              { status: 404, type: 'text/html' },
              { status: 400, type: 'text/html' },
              { status: 500 },
              { body: '<html>sign in</html>', type: 'text/html' },
              { throws: true },
            ][Math.floor(r() * 5)],
          );
        for (const answer of answers) {
          lines.push(`refresh ${step} ${canon(answer)} -> ${await outcome(run('sheet1', answer))}`);
          lines.push(`stored ${await outcome(m.store.loadDataset('sheet1'))}`);
        }
      }
      lines.push(`plain -> ${await outcome(run('plain', { body: csv }))}`);
      lines.push(`missing -> ${await outcome(run('missing', { body: csv }))}`);
      lines.push(`fetch calls ${canon(calls)}`);
      lines.push(`index ${canon(m.store.loadIndex())}`);
      return finish(lines, p);
    });
  } finally {
    g.fetch = savedFetch;
    clearPlatform();
  }
}
