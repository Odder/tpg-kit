/**
 * State and actions for the dataset editor. The views only read signals and
 * call actions; everything that mutates a dataset goes through here so undo,
 * the map layer and saving stay in step.
 *
 * Big arrays live in plain objects (`Working`), not Solid stores — edits bump
 * `version` (anything changed) and `posVersion` (positions or rows changed).
 *
 * The views read the signals; the actions read plain values. Solid shows a write
 * at its next flush, and an action often needs what was written a line before
 * (the dataset just opened, the point just selected), so what the actions ask
 * about is kept as a cell (@tpg-kit/solid's): the open dataset, the index, the
 * selection, the map's zoom, the two "busy" marks and the pasted old files.
 */
import { createEffect, createMemo, createSignal, onCleanup } from 'solid-js';
import type { PointLayerApi, PointSource } from '@tpg-kit/map';
import { identifyLocationsBatch, type LocationInfo } from '@tpg-kit/import';
import { coordinateQuery, parseCoordCell } from '@tpg-kit/import';
import { nearestIndices } from '@tpg-kit/import';
import { toCsv } from '@tpg-kit/import';
import { settleOrder } from '@tpg-kit/import';
import { cell } from '@tpg-kit/solid';
import { parseInBackground } from '../parse-client';
import { CHUNKY_ROWS } from '@tpg-kit/import';
import { rowSpotKey, syncWithTracker, trackerKeyColumn } from '@tpg-kit/import';
import { linkedPoints, linkedRounds } from '@tpg-kit/shell/sources';
import { fetchSheet, mergeSheet, newSheetSource, prepareRefresh, rowSheetKey, sheetKeyColumn } from '@tpg-kit/import';
import { siteFetch } from '@tpg-kit/shell/api';
import { trackerMeta } from '@tpg-kit/shell/tracker';
import type { PointOccurrence } from '@tpg-kit/import';
import type { User } from '@tpg-kit/import';
import {
  datasetFromLegacy,
  legacyStatuses,
  loadLegacyFiles,
  migrateLegacyFiles,
  parseLegacyBundle,
  recordCopy,
  type LegacyFile,
} from '@tpg-kit/browser/datasets';
import { datasetFromPoints, deleteDatasetContent, loadDataset, loadIndex, newDatasetId, removeMeta, saveDataset } from '@tpg-kit/browser/datasets';
import type { Dataset, DatasetMeta, ImportReport, Roles, SheetSource } from '@tpg-kit/import';
import {
  addColumn,
  appendRows,
  deleteRows,
  duplicates,
  fieldColumns,
  indexOfId,
  isPlaced,
  moveRow,
  nameAt,
  openWorking,
  placedCount,
  popColumn,
  positionChanges,
  restoreRows,
  setCells,
  setRoles,
  type Patch,
  type Working,
} from '@tpg-kit/import';
import { parseCoordinate } from '@tpg-kit/geo';
import { oneLine } from '@tpg-kit/geo';
import type { Coordinate, Point } from '@tpg-kit/geo';

export type Filter = 'all' | 'unnamed' | 'nolocation' | 'duplicates' | 'untracked';
export type SortMode = 'file' | 'name';

export interface ImportSummary {
  datasetId: string;
  filename: string;
  report: ImportReport;
  /** "position from Latitude + Longitude, name from Title" */
  text: string;
}

interface UndoEntry {
  label: string;
  run: () => void | Promise<void>;
}

const OPEN_KEY = 'tpg_datasets_open';
/** Opening a sheet-linked dataset last read longer ago than this reads the sheet again. */
const SHEET_STALE_MS = 10 * 60_000;
/** Close enough to see the streets around a point when you select one. */
const DETAIL_ZOOM = 15;
/** How many points a coordinate search ranks — the part anyone scrolls. */
export const NEAREST_SHOWN = 500;
const SAVE_DELAY = 600;
const CACHE_SIZE = 3;

const placeKey = (lat: number, lng: number) => `${lat.toFixed(4)},${lng.toFixed(4)}`;

export function describeRoles(ds: Dataset): string {
  const h = (i: number | null) => (i === null ? '' : ds.headers[i]);
  const { roles } = ds;
  const pos =
    roles.coord !== null
      ? `position from ${h(roles.coord)}`
      : roles.lat !== null && roles.lng !== null
        ? `position from ${h(roles.lat)} + ${h(roles.lng)}`
        : 'no position column';
  const name = roles.name !== null ? `name from ${h(roles.name)}` : 'no name column';
  return `${pos}, ${name}`;
}

/**
 * A field the page asks to take the focus (a new point's name, the add-point bar on P). The view that
 * shows the field gives it `ref()` and so says how; `ask()` focuses it once this turn's changes are
 * on the page, because the field may only come to be with them (a point selected and its editor
 * mounted in one flush). Asked while nothing shows the field, the request is dropped.
 */
function focusTarget() {
  let focus: (() => void) | null = null;
  return {
    /** The field's ref, as a directive: called in the view's setup, it forgets the field with the view. `select` marks its text too. */
    ref(opts: { select?: boolean } = {}) {
      let mine: (() => void) | null = null;
      onCleanup(() => {
        if (focus === mine) focus = null;
      });
      return (el: HTMLInputElement) => {
        mine = () => {
          el.focus();
          if (opts.select) el.select();
        };
        focus = mine;
      };
    },
    ask() {
      // After the flush this turn's writes started (it was queued first).
      queueMicrotask(() => focus?.());
    },
  };
}

export function createDatasetEditor() {
  const [index, setIndex, indexNow] = cell<DatasetMeta[]>(loadIndex());
  const [current, setCurrent, currentNow] = cell<Working | null>(null, { equals: false });
  const [version, setVersion] = createSignal(0);
  const [posVersion, setPosVersion] = createSignal(0);
  const [opening, setOpening] = createSignal(false);
  const [busy, setBusy] = createSignal<string | null>(null);
  const [saveState, setSaveState] = createSignal<'saved' | 'saving' | 'failed'>('saved');
  const [selectedId, setSelectedId, selectedIdNow] = cell<number | null>(null);
  const [query, setQueryNow] = createSignal('');
  const [search, setSearch] = createSignal('');
  const [filter, setFilter] = createSignal<Filter>('all');
  const [sort, setSort] = createSignal<SortMode>('file');
  const [columnsOpen, setColumnsOpen] = createSignal(false);
  const [lastImport, setLastImport] = createSignal<ImportSummary | null>(null);
  const [toast, setToast] = createSignal<{ text: string; undo: boolean; id: number } | null>(null);
  /** The two fields the page asks to take the focus: the selected point's name, the add-point bar. */
  const nameField = focusTarget();
  const addField = focusTarget();
  const [fly, setFly] = createSignal<{ center: Coordinate; zoom: number } | null>(null);
  const [fitBounds, setFitBounds] = createSignal<[Coordinate, Coordinate] | null>(null);
  const [places, setPlaces] = createSignal(new Map<string, LocationInfo | null>());
  const [renaming, setRenaming] = createSignal(false);
  // only the actions ask how close the map is; no view shows it
  const [, setMapZoom, mapZoomNow] = cell(0);
  const [legacyOpen, setLegacyOpen] = createSignal(false);
  // old-editor files pasted in from another site (merged with this site's by id)
  const [legacyBundle, setLegacyBundle, legacyBundleNow] = cell<LegacyFile[]>([]);
  const [legacyVersion, setLegacyVersion] = createSignal(0);
  const [linkOpen, setLinkOpen] = createSignal<null | 'link' | 'new'>(null);
  const [syncing, setSyncing, syncingNow] = cell(false);
  /** The "Google Sheet, kept in sync" dialog. */
  const [sheetLinkOpen, setSheetLinkOpen] = createSignal(false);
  const [sheetBusy, setSheetBusy, sheetBusyNow] = cell(false);

  let layer: PointLayerApi | null = null;
  const cache = new Map<string, Working>();
  const undoStack: UndoEntry[] = [];
  const saveTimers = new Map<string, ReturnType<typeof setTimeout>>();
  const pendingSaves = new Map<string, Working>();
  const inflight = new Map<string, Promise<void>>();
  let toastTimer: ReturnType<typeof setTimeout> | undefined;
  let toastSeq = 0;
  let searchTimer: ReturnType<typeof setTimeout> | undefined;

  // ── plumbing ───────────────────────────────────────────────────────

  const src = (w: Working): PointSource => ({ ids: w.ids, lat: w.lat, lng: w.lng });

  function bindLayer(api: PointLayerApi) {
    layer = api;
    const w = currentNow();
    if (w) api.reset(src(w));
  }

  function remember(w: Working) {
    cache.delete(w.ds.id);
    cache.set(w.ds.id, w);
    while (cache.size > CACHE_SIZE) {
      const oldest = cache.keys().next().value as string;
      if (pendingSaves.has(oldest)) break;
      cache.delete(oldest);
    }
  }

  function showToast(text: string, undo = false) {
    clearTimeout(toastTimer);
    const id = ++toastSeq;
    setToast({ text, undo, id });
    toastTimer = setTimeout(() => setToast((t) => (t?.id === id ? null : t)), undo ? 7000 : 3500);
  }

  function pushUndo(label: string, run: UndoEntry['run'], toastText = label) {
    undoStack.push({ label, run });
    if (undoStack.length > 100) undoStack.shift();
    showToast(toastText, true);
  }

  async function undo() {
    const entry = undoStack.pop();
    if (!entry) return showToast('Nothing to undo');
    await entry.run();
    showToast(`Undone: ${entry.label.charAt(0).toLowerCase()}${entry.label.slice(1)}`);
  }

  function hasPatch(p?: Patch) {
    return !!p && !!(p.add?.length || p.update?.length || p.remove?.length);
  }

  /** Every mutation ends here: map, reactive views, save. */
  function afterEdit(w: Working, patch?: Patch, opts: { positions?: boolean; reset?: boolean } = {}) {
    if (w === currentNow()) {
      if (opts.reset) layer?.reset(src(w));
      else if (hasPatch(patch)) layer?.patch(src(w), patch!, (id) => indexOfId(w, id));
      setVersion((v) => v + 1);
      if (opts.positions || opts.reset || hasPatch(patch)) setPosVersion((v) => v + 1);
    }
    scheduleSave(w);
  }

  function scheduleSave(w: Working) {
    const id = w.ds.id;
    clearTimeout(saveTimers.get(id));
    pendingSaves.set(id, w);
    if (w === currentNow()) setSaveState('saving');
    saveTimers.set(
      id,
      setTimeout(() => void saveNow(id), SAVE_DELAY),
    );
  }

  async function saveNow(id: string) {
    const w = pendingSaves.get(id);
    clearTimeout(saveTimers.get(id));
    saveTimers.delete(id);
    if (!w) return;
    pendingSaves.delete(id);
    // one save per dataset at a time, in order
    const run = (inflight.get(id) ?? Promise.resolve()).then(async () => {
      const ok = await saveDataset(w.ds, placedCount(w), { lat: w.lat, lng: w.lng });
      if (ok) setIndex(loadIndex());
      if (w === currentNow()) setSaveState(ok ? (pendingSaves.has(id) ? 'saving' : 'saved') : 'failed');
    });
    inflight.set(id, run);
    await run;
    if (inflight.get(id) === run) inflight.delete(id);
  }

  function flushSaves() {
    for (const id of [...pendingSaves.keys()]) void saveNow(id);
  }

  function uniqueName(base: string): string {
    const taken = new Set(indexNow().map((m) => m.name.toLowerCase()));
    if (!taken.has(base.toLowerCase())) return base;
    for (let k = 2; ; k++) if (!taken.has(`${base} ${k}`.toLowerCase())) return `${base} ${k}`;
  }

  /**
   * Fly to a point close enough to make sense of it, without ever pulling the
   * view back out when you're already closer in.
   */
  function flyToPoint(c: Coordinate) {
    // the jitter keeps the map from ignoring a repeat of the same camera
    setFly({ center: c, zoom: Math.max(mapZoomNow(), DETAIL_ZOOM) + Math.random() * 1e-6 });
  }

  function fitTo(w: Working) {
    let s = 90,
      n = -90,
      west = 180,
      east = -180,
      any = false;
    for (let r = 0; r < w.ids.length; r++) {
      const la = w.lat[r];
      if (la !== la) continue;
      const lo = w.lng[r];
      any = true;
      if (la < s) s = la;
      if (la > n) n = la;
      if (lo < west) west = lo;
      if (lo > east) east = lo;
    }
    if (!any) return;
    if (east - west > 180) setFly({ center: { lat: 20, lng: 0 }, zoom: 1.2 + Math.random() * 1e-6 });
    else if (n - s < 0.01 && east - west < 0.01) setFly({ center: { lat: n, lng: east }, zoom: 12 });
    // the map ignores identical bounds, so nudge them to re-fit on demand
    else
      setFitBounds([
        { lat: s - Math.random() * 1e-9, lng: west },
        { lat: n, lng: east },
      ]);
  }

  // ── datasets ───────────────────────────────────────────────────────

  async function init(opts: { datasetId?: string } = {}) {
    // Anything in the old editor that hasn't been brought over yet comes over now
    // (one app-wide migration — the layout may already have started it).
    const moved = await migrateLegacyFiles();
    setIndex(loadIndex());
    setLegacyVersion((v) => v + 1);
    if (moved.files > 0) {
      showToast(`Brought over ${moved.files} file${moved.files === 1 ? '' : 's'} (${moved.points.toLocaleString('en-US')} points) from the old editor`);
    }
    const last = opts.datasetId ?? localStorage.getItem(OPEN_KEY);
    const first = indexNow().find((m) => m.id === last) ?? indexNow()[0];
    if (first) await open(first.id);
  }

  async function open(id: string, opts: { fit?: boolean } = {}) {
    if (currentNow()?.ds.id === id) return;
    let w = cache.get(id);
    if (!w) {
      setOpening(true);
      const loaded = await loadDataset(id);
      setOpening(false);
      if (!loaded) {
        setIndex(removeMeta(id));
        return showToast("That dataset couldn't be opened — it may have been deleted in another tab");
      }
      w = openWorking(loaded.ds, loaded.lat, loaded.lng);
    }
    remember(w);
    setSelectedId(null);
    setColumnsOpen(false);
    setQueryNow('');
    setSearch('');
    setFilter('all');
    setRenaming(false);
    setCurrent(w);
    setSaveState(pendingSaves.has(id) ? 'saving' : 'saved');
    setVersion((v) => v + 1);
    setPosVersion((v) => v + 1);
    try {
      localStorage.setItem(OPEN_KEY, id);
    } catch {}
    layer?.reset(src(w));
    if (opts.fit !== false) fitTo(w);
    if (w.ds.link) void syncLink(w, 'open');
    // A sheet-linked dataset reads its sheet again when it's been a while.
    if (w.ds.sheet && Date.now() - w.ds.sheet.readAt > SHEET_STALE_MS) void refreshSheet(w, 'open');
  }

  function close() {
    setCurrent(null);
    setSelectedId(null);
    setColumnsOpen(false);
    layer?.reset({ ids: [], lat: [], lng: [] });
  }

  async function adopt(ds: Dataset, lat?: ArrayLike<number>, lng?: ArrayLike<number>): Promise<Working> {
    return adoptWorking(openWorking(ds, lat, lng));
  }

  /** Save a working dataset as a (new or restored) dataset and open it. */
  async function adoptWorking(w: Working): Promise<Working> {
    const ds = w.ds;
    remember(w);
    await saveDataset(ds, placedCount(w), { lat: w.lat, lng: w.lng });
    setIndex(loadIndex());
    await open(ds.id);
    return w;
  }

  async function removeDataset(id: string, opts: { undoable?: boolean } = {}) {
    const w = cache.get(id) ?? (await loadDataset(id).then((l) => (l ? openWorking(l.ds, l.lat, l.lng) : null)));
    clearTimeout(saveTimers.get(id));
    saveTimers.delete(id);
    pendingSaves.delete(id);
    cache.delete(id);
    await inflight.get(id); // a save finishing after the delete would resurrect it
    await deleteDatasetContent(id);
    const left = removeMeta(id);
    setIndex(left);
    if (currentNow()?.ds.id === id) {
      const next = left[0];
      if (next) await open(next.id);
      else close();
    }
    if (opts.undoable !== false && w) {
      // restore the very same Working, so older undo entries still point at live data
      pushUndo(`Deleted ${w.ds.name}`, async () => {
        await adoptWorking(w);
      });
    }
  }

  async function createEmpty() {
    const now = Date.now();
    const ds: Dataset = {
      id: newDatasetId(),
      name: uniqueName('Untitled dataset'),
      headers: ['name', 'latitude', 'longitude'],
      cols: [[], [], []],
      roles: { name: 0, lat: 1, lng: 2, coord: null },
      createdAt: now,
      modifiedAt: now,
    };
    await adopt(ds);
    setRenaming(true);
  }

  function rename(name: string) {
    const w = currentNow();
    const next = name.trim();
    setRenaming(false);
    if (!w || !next || next === w.ds.name) return;
    const before = w.ds.name;
    w.ds.name = next;
    w.ds.modifiedAt = Date.now();
    afterEdit(w);
    saveNow(w.ds.id);
    pushUndo(`Renamed to ${next}`, () => {
      w.ds.name = before;
      afterEdit(w);
    });
  }

  async function duplicate() {
    const w = currentNow();
    if (!w) return;
    const now = Date.now();
    const ds: Dataset = {
      ...w.ds,
      id: newDatasetId(),
      name: uniqueName(`${w.ds.name} copy`),
      headers: [...w.ds.headers],
      cols: w.ds.cols.map((c) => c.slice()),
      roles: { ...w.ds.roles },
      link: w.ds.link ? { ...w.ds.link, hidden: [...w.ds.link.hidden] } : undefined,
      createdAt: now,
      modifiedAt: now,
    };
    await adopt(ds, w.lat, w.lng);
    showToast(`Duplicated as ${ds.name}`);
  }

  function exportCsv() {
    const w = currentNow();
    if (!w) return;
    const blob = new Blob([toCsv(w.ds.headers, w.ds.cols)], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${w.ds.name.replace(/[\\/:*?"<>|]+/g, '_')}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  // ── the old editor ─────────────────────────────────────────────────

  /** The old editor's files (this site's and the pasted ones, by id) and what became of each. */
  const legacyOf = (bundle: LegacyFile[], datasets: DatasetMeta[]) => {
    const byId = new Map<string, LegacyFile>();
    for (const f of loadLegacyFiles()) byId.set(f.id, f);
    for (const f of bundle) byId.set(f.id, f);
    return legacyStatuses([...byId.values()], datasets);
  };
  const legacy = createMemo(() => {
    legacyVersion();
    return legacyOf(legacyBundle(), index());
  });
  /** The same list as it is now: a copy the last line recorded is in it. */
  const legacyNow = () => legacyOf(legacyBundleNow(), indexNow());

  /**
   * Copy one old-editor file into a dataset. If it was copied before and that
   * copy still exists, the copy is replaced in place (same dataset, undoable).
   */
  async function copyLegacy(file: LegacyFile, opts: { quiet?: boolean; open?: boolean } = {}) {
    const status = legacyNow().find((l) => l.file.id === file.id);
    const ds = datasetFromLegacy(file);
    const replacing = status?.state === 'changed' || status?.state === 'copied' ? status.datasetId : undefined;
    let previous: Working | null = null;
    if (replacing) {
      previous = cache.get(replacing) ?? (await loadDataset(replacing).then((l) => (l ? openWorking(l.ds, l.lat, l.lng) : null)));
      ds.id = replacing;
      if (previous) ds.name = previous.ds.name; // keep a rename made to the copy
      ds.modifiedAt = Date.now();
      clearTimeout(saveTimers.get(replacing));
      pendingSaves.delete(replacing);
      await inflight.get(replacing);
    }
    const w = openWorking(ds);
    remember(w);
    await saveDataset(ds, placedCount(w), { lat: w.lat, lng: w.lng });
    recordCopy(file, ds.id);
    setIndex(loadIndex());
    setLegacyVersion((v) => v + 1);
    if (replacing && currentNow()?.ds.id === replacing) swapCurrent(w);
    if (opts.open) await open(ds.id);
    if (opts.quiet) return;
    if (previous) {
      const prev = previous;
      pushUndo(`Replaced ${prev.ds.name} with the old editor's version`, async () => {
        remember(prev);
        await saveDataset(prev.ds, placedCount(prev), { lat: prev.lat, lng: prev.lng });
        setIndex(loadIndex());
        if (currentNow()?.ds.id === prev.ds.id) swapCurrent(prev);
      });
    } else {
      showToast(`Copied ${file.name} (${file.points.length.toLocaleString('en-US')} points)`);
    }
  }

  function swapCurrent(w: Working) {
    setSelectedId(null);
    setCurrent(w);
    setVersion((v) => v + 1);
    setPosVersion((v) => v + 1);
    layer?.reset(src(w));
  }

  async function copyAllLegacy() {
    const todo = legacyNow().filter((l) => l.state === 'new' || l.state === 'copy-deleted');
    for (const l of todo) await copyLegacy(l.file, { quiet: true });
    if (todo.length) showToast(`Copied ${todo.length} file${todo.length === 1 ? '' : 's'} from the old editor`);
  }

  /** The old editor's raw storage JSON, brought in from another site. */
  async function importLegacyBundle(files: LegacyFile[]) {
    const byId = new Map(legacyBundleNow().map((f) => [f.id, f]));
    for (const f of files) byId.set(f.id, f);
    setLegacyBundle([...byId.values()]);
    const fresh = legacyNow().filter((l) => l.state === 'new' && files.some((f) => f.id === l.file.id));
    for (const l of fresh) await copyLegacy(l.file, { quiet: true });
    if (fresh[0] && !currentNow()) {
      const first = legacyNow().find((l) => l.file.id === fresh[0].file.id);
      if (first?.datasetId) await open(first.datasetId);
    }
    showToast(
      fresh.length
        ? `Brought over ${fresh.length} of ${files.length} old editor file${files.length === 1 ? '' : 's'}`
        : `All ${files.length} old editor file${files.length === 1 ? ' is' : 's are'} already here`,
    );
    setLegacyOpen(true);
  }

  // ── importing ──────────────────────────────────────────────────────

  async function importSource(
    source: File | string,
    filename: string,
    opts: { name?: string; label?: string; sheet?: SheetSource; checkColumns?: boolean } = {},
  ) {
    const label = opts.label ?? (filename || 'pasted text');
    setBusy(`Reading ${label}…`);
    try {
      const looksLikeJson = typeof source === 'string' ? /^\s*"?\[/.test(source) : /\.json$/i.test(filename);
      if (looksLikeJson) {
        const bundle = parseLegacyBundle(typeof source === 'string' ? source : await source.text());
        if (bundle) return await importLegacyBundle(bundle);
      }
      const parsed = await parseInBackground(source, filename);
      const rows = parsed.cols[0]?.length ?? 0;
      if (rows === 0) return showToast(`${label} doesn't have any rows I can read`);
      let { roles, headers, lat, lng } = parsed;
      const report = { ...parsed.report };
      if (report.orderAmbiguous && roles.lat !== null && roles.lng !== null) {
        setBusy('Checking which column is latitude…');
        const verdict = await settleOrder(lat, lng);
        if (verdict.swap) {
          roles = { ...roles, lat: roles.lng, lng: roles.lat };
          [lat, lng] = [lng, lat];
          if (!report.hasHeader) {
            headers = [...headers];
            [headers[roles.lat!], headers[roles.lng!]] = ['latitude', 'longitude'];
          }
        }
        if (verdict.sure && !report.reason) report.confidence = 'sure';
        else if (!report.reason) {
          report.reason = "I can't tell which of these columns is latitude and which is longitude — check the dots on the map.";
        }
      }
      const now = Date.now();
      const base = opts.name ?? (filename ? filename.replace(/\.(csv|tsv|txt|kml|geojson|json)$/i, '') : 'Pasted points');
      const ds: Dataset = {
        id: newDatasetId(),
        name: uniqueName(base),
        headers,
        cols: parsed.cols,
        roles,
        createdAt: now,
        modifiedAt: now,
        ...(opts.sheet ? { sheet: opts.sheet } : {}),
      };
      await adopt(ds, lat, lng);
      const text = report.hasHeader ? describeRoles(ds) : `no header row, so I named the columns: ${describeRoles(ds)}`;
      const summary: ImportSummary = { datasetId: ds.id, filename: label, report, text };
      setLastImport(summary);
      // Headed for My CSV: always show the column check — the title column is
      // what goes wrong when nobody looks. The check is this dataset's: with
      // another one open by now (two files read at once), its panel is left alone.
      if (currentNow()?.ds.id === ds.id) setColumnsOpen(report.confidence === 'unsure' || !!opts.checkColumns);
      const extra = report.skipped ? ` · ${report.skipped} non-point feature${report.skipped === 1 ? '' : 's'} left out` : '';
      pushUndo(`Imported ${label}`, () => removeDataset(ds.id, { undoable: false }), `Imported ${rows.toLocaleString('en-US')} rows from ${label}${extra}`);
    } catch (e) {
      console.warn('[datasets] import failed', e);
      showToast(`I couldn't read ${label}: ${e instanceof Error ? e.message : 'unknown error'}`);
    } finally {
      setBusy(null);
    }
  }

  async function importPoints(points: Point[], name: string) {
    if (points.length === 0) return showToast(`${name} doesn't have any points`);
    const ds = datasetFromPoints(uniqueName(name), points);
    await adopt(ds);
    pushUndo(`Imported ${name}`, () => removeDataset(ds.id, { undoable: false }), `Imported ${points.length.toLocaleString('en-US')} points from ${name}`);
  }

  /** Move every row of `sourceId` into `targetId`, matching columns by header name. */
  async function mergeInto(sourceId: string, targetId: string) {
    const from = cache.get(sourceId);
    if (!from) return;
    let to = cache.get(targetId);
    if (!to) {
      const l = await loadDataset(targetId);
      if (!l) return;
      to = openWorking(l.ds, l.lat, l.lng);
    }
    const target = to;
    const n = from.ids.length;
    const headerCount = target.ds.headers.length;
    const rolesBefore = { ...target.ds.roles };
    const lookup = new Map(target.ds.headers.map((h, i) => [h.toLowerCase(), i]));
    const fr = from.ds.roles;
    const newIds = appendRows(target, n);
    const start = target.ids.length - n;
    // position: through the target's own format
    for (let k = 0; k < n; k++) {
      if (from.lat[k] !== from.lat[k]) continue;
      for (const ch of positionChanges(target, newIds[k], from.lat[k], from.lng[k])) target.ds.cols[ch.c][start + k] = ch.value;
      target.lat[start + k] = from.lat[k];
      target.lng[start + k] = from.lng[k];
    }
    // name
    if (fr.name !== null) {
      if (target.ds.roles.name === null) target.ds.roles.name = addColumn(target, 'name');
      const tc = target.ds.roles.name;
      for (let k = 0; k < n; k++) target.ds.cols[tc][start + k] = from.ds.cols[fr.name][k];
    }
    // everything else by header name
    for (const c of fieldColumns(from)) {
      const key = from.ds.headers[c].toLowerCase();
      let tc = lookup.get(key);
      const tr = target.ds.roles;
      if (tc === undefined || tc === tr.lat || tc === tr.lng || tc === tr.coord || tc === tr.name) {
        tc = addColumn(target, from.ds.headers[c]);
        lookup.set(key, tc);
      }
      for (let k = 0; k < n; k++) target.ds.cols[tc][start + k] = from.ds.cols[c][k];
    }
    target.ds.modifiedAt = Date.now();
    remember(target);
    await removeDataset(sourceId, { undoable: false });
    await open(targetId, { fit: false });
    afterEdit(target, undefined, { positions: true });
    setLastImport(null);
    setColumnsOpen(false);
    pushUndo(`Added ${n.toLocaleString('en-US')} rows to ${target.ds.name}`, () => {
      afterEdit(target, deleteRows(target, newIds).patch);
      while (target.ds.headers.length > headerCount) popColumn(target);
      target.ds.roles = rolesBefore;
      afterEdit(target, undefined, { reset: true });
    });
  }

  /** Clipboard text: one coordinate adds a point, anything bigger imports. */
  function pasteText(text: string) {
    const trimmed = text.trim();
    if (!trimmed) return;
    const lines = trimmed.split(/\r?\n/).filter((l) => l.trim());
    // JSON (the old editor's data, GeoJSON) is never "one coordinate", however it's laid out
    const json = /^"?[[{]/.test(trimmed);
    if (lines.length === 1 && lines[0].length <= 300 && !json && currentNow()) {
      const cell = parseCoordCell(lines[0]);
      const c = cell ? { lat: cell[0], lng: cell[1] } : parseCoordinate(lines[0]);
      if (c) {
        addPointAt(c);
        flyToPoint(c);
        return;
      }
    }
    void importSource(trimmed, '');
  }

  // ── rows ───────────────────────────────────────────────────────────

  function select(id: number | null, opts: { fly?: boolean; focusName?: boolean } = {}) {
    setSelectedId(id);
    const w = currentNow();
    if (id === null || !w) return;
    const r = indexOfId(w, id);
    if (opts.fly && r !== -1 && isPlaced(w, r)) flyToPoint({ lat: w.lat[r], lng: w.lng[r] });
    if (opts.focusName) nameField.ask();
  }

  function editCell(id: number, c: number, value: string) {
    const w = currentNow();
    if (!w) return;
    const r = indexOfId(w, id);
    if (r === -1 || w.ds.cols[c][r] === value.trim()) return;
    const { before, patch } = setCells(w, [{ id, c, value }]);
    afterEdit(w, patch);
    pushUndo(`Edited ${w.ds.headers[c]}`, () => afterEdit(w, setCells(w, before).patch));
  }

  function setName(id: number, raw: string) {
    const w = currentNow();
    if (!w) return;
    const value = oneLine(raw);
    if (w.ds.roles.name !== null) {
      // The box shows the name on one line: left as shown, it's no edit, even
      // when the cell itself still holds a line break from the import.
      const r = indexOfId(w, id);
      if (r !== -1 && nameAt(w, r) === value.trim()) return;
      return editCell(id, w.ds.roles.name, value);
    }
    if (!value.trim()) return;
    const rolesBefore = { ...w.ds.roles };
    w.ds.roles.name = addColumn(w, 'name');
    const { patch } = setCells(w, [{ id, c: w.ds.roles.name, value }]);
    afterEdit(w, patch);
    pushUndo('Named a point', () => {
      popColumn(w);
      w.ds.roles = rolesBefore;
      afterEdit(w);
    });
  }

  function moveTo(id: number, c: Coordinate) {
    const w = currentNow();
    if (!w) return;
    const headerCount = w.ds.headers.length;
    const rolesBefore = { ...w.ds.roles };
    const { before, patch } = setCells(w, positionChanges(w, id, c.lat, c.lng));
    afterEdit(w, patch);
    pushUndo('Moved a point', () => {
      afterEdit(w, setCells(w, before).patch);
      if (w.ds.headers.length > headerCount) {
        while (w.ds.headers.length > headerCount) popColumn(w);
        w.ds.roles = rolesBefore;
        afterEdit(w, undefined, { reset: true });
      }
    });
  }

  function addPointAt(c: Coordinate) {
    addPoints([c]);
  }

  /**
   * Add points at coordinates. One point gets selected with its name ready to
   * type; several are added in one go (one undo) and framed on the map.
   */
  function addPoints(coords: Coordinate[], opts: { fly?: boolean } = {}) {
    const w = currentNow();
    if (!w || coords.length === 0) return;
    const headerCount = w.ds.headers.length;
    const rolesBefore = { ...w.ds.roles };
    const ids = appendRows(w, coords.length);
    const changes = coords.flatMap((c, k) => positionChanges(w, ids[k], c.lat, c.lng));
    const { patch } = setCells(w, changes);
    afterEdit(w, patch);
    setFilter('all');
    setQueryNow('');
    setSearch('');
    if (ids.length === 1) {
      select(ids[0], { focusName: true });
      if (opts.fly) flyToPoint(coords[0]);
    } else {
      setSelectedId(null);
      if (opts.fly) {
        let s = 90,
          n = -90,
          west = 180,
          east = -180;
        for (const c of coords) {
          s = Math.min(s, c.lat);
          n = Math.max(n, c.lat);
          west = Math.min(west, c.lng);
          east = Math.max(east, c.lng);
        }
        setFitBounds([
          { lat: s - Math.random() * 1e-9, lng: west },
          { lat: n, lng: east },
        ]);
      }
    }
    const label = ids.length === 1 ? 'Added a point' : `Added ${ids.length} points`;
    pushUndo(label, () => {
      afterEdit(w, deleteRows(w, ids).patch);
      while (w.ds.headers.length > headerCount) popColumn(w);
      w.ds.roles = rolesBefore;
      const sel = selectedIdNow();
      if (sel !== null && ids.includes(sel)) setSelectedId(null);
      afterEdit(w);
    });
  }

  function deletePoints(ids: number[], label: string) {
    const w = currentNow();
    if (!w || ids.length === 0) return;
    // tracker spots you delete stay deleted on the next sync
    const link = w.ds.link;
    const hiddenBefore = link ? [...link.hidden] : [];
    if (link) {
      for (const id of ids) {
        const r = indexOfId(w, id);
        const key = r === -1 ? '' : rowSpotKey(w, r);
        if (key && !link.hidden.includes(key)) link.hidden.push(key);
      }
    }
    // …and so do sheet rows on the next refresh
    const sheet = w.ds.sheet;
    const sheetHiddenBefore = sheet ? [...sheet.hidden] : [];
    if (sheet) {
      for (const id of ids) {
        const r = indexOfId(w, id);
        const key = r === -1 ? '' : rowSheetKey(w, r);
        if (key && !sheet.hidden.includes(key)) sheet.hidden.push(key);
      }
    }
    const { removed, patch } = deleteRows(w, ids);
    const sel = selectedIdNow();
    if (sel !== null && ids.includes(sel)) setSelectedId(null);
    afterEdit(w, patch, { positions: true });
    pushUndo(label, () => {
      if (link) link.hidden = hiddenBefore;
      if (sheet) sheet.hidden = sheetHiddenBefore;
      afterEdit(w, restoreRows(w, removed), { positions: true });
    });
  }

  /** The list is showing the file's own order — the only view where a drop position means something. */
  const canReorder = () => filter() === 'all' && !search().trim() && sort() === 'file';

  /** Drag a point to another place in the file's order: it becomes row `to`. */
  function reorderPoint(id: number, to: number) {
    const w = currentNow();
    if (!w) return;
    const from = moveRow(w, id, to);
    if (from === -1 || indexOfId(w, id) === from) return;
    // A move changes which row every point between the two places is: what's kept by row (the
    // duplicates) is worked out again.
    afterEdit(w, undefined, { positions: true });
    pushUndo('Moved a point', () => {
      moveRow(w, id, from);
      afterEdit(w, undefined, { positions: true });
    });
  }

  function changeRoles(roles: Roles) {
    const w = currentNow();
    if (!w) return;
    const before = { ...w.ds.roles };
    setRoles(w, roles);
    afterEdit(w, undefined, { reset: true });
    setLastImport((imp) => (imp?.datasetId === w.ds.id ? { ...imp, text: describeRoles(w.ds) } : imp));
    pushUndo('Changed columns', () => {
      setRoles(w, before);
      afterEdit(w, undefined, { reset: true });
    });
  }

  function renameColumn(c: number, name: string) {
    const w = currentNow();
    const next = name.trim();
    if (!w || !next || w.ds.headers[c] === next) return;
    const before = w.ds.headers[c];
    w.ds.headers[c] = next;
    w.ds.modifiedAt = Date.now();
    afterEdit(w);
    pushUndo(`Renamed column to ${next}`, () => {
      w.ds.headers[c] = before;
      afterEdit(w);
    });
  }

  // ── Google Sheet link ──────────────────────────────────────────────

  /** Start a dataset that follows a Google Sheet. Resolves true when it worked. */
  async function importSheet(url: string, opts: { checkColumns?: boolean } = {}): Promise<boolean> {
    const link = url.trim();
    setSheetBusy(true);
    try {
      const { text, title } = await fetchSheet(link, siteFetch());
      await importSource(text, '', { name: title ?? 'Google Sheet', label: 'the sheet', sheet: newSheetSource(link), ...opts });
      // Mark what came from the sheet (and leave out its rows without a
      // location). Part of the import: its Undo removes the whole dataset.
      const w = currentNow();
      if (!w?.ds.sheet || w.ds.sheet.url !== link || w.ds.sheet.readAt) return false;
      const out = mergeSheet(w, prepareRefresh(text, w.ds.headers, w.ds.roles), w.ds.sheet);
      afterEdit(w, undefined, { reset: true });
      const linked = w.ids.length;
      showToast(
        `Linked ${linked.toLocaleString('en-US')} row${linked === 1 ? '' : 's'} from the sheet` +
          (out.removed ? ` · left out ${out.removed} without a location` : ''),
        true,
      );
      return true;
    } catch (e) {
      showToast(e instanceof Error ? e.message : String(e));
      return false;
    } finally {
      setSheetBusy(false);
    }
  }

  /**
   * Read the sheet again and bring its changes in — without undoing yours:
   * cells you edited, rows you added or deleted all stay as you left them.
   * Undoable.
   */
  async function refreshSheet(w: Working, why: 'open' | 'manual'): Promise<void> {
    const sheet = w.ds.sheet;
    if (!sheet || sheetBusyNow()) return;
    setSheetBusy(true);
    try {
      const { text } = await fetchSheet(sheet.url, siteFetch());
      const out = mergeSheet(w, prepareRefresh(text, w.ds.headers, w.ds.roles), sheet);
      if (!out.changed) {
        // Remember the read, but leave modifiedAt alone: nothing to republish.
        scheduleSave(w);
        setVersion((v) => v + 1);
        if (why === 'manual') showToast('Already up to date with the sheet');
        return;
      }
      dropLostSelection(w);
      afterEdit(w, undefined, { reset: true });
      const bits = [
        out.added ? `${out.added.toLocaleString('en-US')} new` : '',
        out.updated ? `${out.updated.toLocaleString('en-US')} updated` : '',
        out.removed ? `${out.removed.toLocaleString('en-US')} removed` : '',
        out.released ? `${out.released} you'd edited kept as yours` : '',
        out.adopted ? `${out.adopted} of yours now in the sheet` : '',
      ].filter(Boolean);
      pushUndo(
        'Refreshed from the sheet',
        () => {
          out.undo();
          dropLostSelection(w);
          afterEdit(w, undefined, { reset: true });
        },
        bits.length ? `Sheet: ${bits.join(', ')}` : 'Refreshed from the sheet',
      );
    } catch (e) {
      // Quiet when it was only the on-open check; say why when asked.
      if (why === 'manual') showToast(e instanceof Error ? e.message : String(e));
      else console.warn('[datasets] sheet refresh failed', e);
    } finally {
      setSheetBusy(false);
    }
  }

  /**
   * The selected point went with a change to `w`'s rows: nothing is selected then. Only for the open
   * dataset: a sheet read that comes back after another dataset was opened leaves that one's selection.
   */
  function dropLostSelection(w: Working) {
    const sel = selectedIdNow();
    if (w === currentNow() && sel !== null && indexOfId(w, sel) === -1) setSelectedId(null);
  }

  /** Keep the rows, stop following the sheet. */
  function unlinkSheet() {
    const w = currentNow();
    const sheet = w?.ds.sheet;
    if (!w || !sheet) return;
    delete w.ds.sheet;
    afterEdit(w);
    pushUndo('Stopped following the sheet', () => {
      w.ds.sheet = sheet;
      afterEdit(w);
    });
  }

  // ── tracker link ───────────────────────────────────────────────────

  /**
   * Merge the player's tracker points into the dataset. Quiet on open when
   * nothing changed; every change that lands is undoable.
   */
  async function syncLink(w: Working, why: 'open' | 'update' | 'manual'): Promise<boolean> {
    const link = w.ds.link;
    if (!link || syncingNow()) return false;
    setSyncing(true);
    try {
      const points = await linkedPoints(link);
      if (!points) {
        if (why === 'manual') showToast("The tracker isn't loaded in this browser yet — import it on Tracker → Settings first");
        return false;
      }
      const syncedBefore = link.syncedAt;
      const out = syncWithTracker(w, points, new Set(link.hidden));
      link.syncedAt = Date.now();
      afterEdit(w, out.patch, { positions: out.added > 0 });
      if (!out.changed) {
        if (why === 'manual') showToast(`Already in sync with ${link.playerName}'s tracker points`);
        return false;
      }
      const bits = [
        out.added ? `${out.added.toLocaleString('en-US')} new tracker point${out.added === 1 ? '' : 's'} added` : '',
        out.newlyMatched ? `${out.newlyMatched.toLocaleString('en-US')} of yours now in the tracker` : '',
        out.released ? `${out.released} left the tracker` : '',
      ].filter(Boolean);
      pushUndo(
        `Synced with ${link.playerName}'s tracker`,
        () => {
          out.undo();
          link.syncedAt = syncedBefore;
          afterEdit(w, undefined, { reset: true });
        },
        bits.length ? `Tracker: ${bits.join(', ')}` : `Synced with ${link.playerName}'s tracker`,
      );
      return true;
    } finally {
      setSyncing(false);
    }
  }

  /** Keep a dataset in sync with a tracker player: the open one, or a new one. */
  async function linkPlayer(user: User, mode: 'link' | 'new') {
    setLinkOpen(null);
    if (mode === 'new' || !currentNow()) {
      const now = Date.now();
      await adopt({
        id: newDatasetId(),
        name: uniqueName(`${user.name}'s points`),
        headers: ['name', 'latitude', 'longitude'],
        cols: [[], [], []],
        roles: { name: 0, lat: 1, lng: 2, coord: null },
        createdAt: now,
        modifiedAt: now,
      });
    }
    const w = currentNow();
    if (!w) return;
    const previous = w.ds.link;
    const link = { playerId: user.discord_id, playerName: user.name, syncedAt: 0, hidden: [] as string[] };
    const points = await linkedPoints(link);
    if (!points) return showToast("The tracker isn't loaded in this browser yet — import it on Tracker → Settings first");
    w.ds.link = link;
    const out = syncWithTracker(w, points, new Set());
    link.syncedAt = Date.now();
    afterEdit(w, out.patch, { positions: true });
    // the map frames the open dataset: one opened while the tracker answered keeps its view
    if (w === currentNow()) fitTo(w);
    pushUndo(
      `Linked to ${user.name}`,
      () => {
        out.undo();
        w.ds.link = previous;
        afterEdit(w, undefined, { reset: true });
      },
      mode === 'new'
        ? `${out.added.toLocaleString('en-US')} tracker points from ${user.name}, kept in sync`
        : `Linked to ${user.name}: ${out.yoursInTracker.toLocaleString('en-US')} of your points are in the tracker, ${out.added.toLocaleString('en-US')} added`,
    );
  }

  function unlinkPlayer() {
    const w = currentNow();
    const link = w?.ds.link;
    if (!w || !link) return;
    w.ds.link = undefined;
    w.ds.modifiedAt = Date.now();
    afterEdit(w);
    pushUndo(`Stopped syncing with ${link.playerName}`, () => {
      w.ds.link = link;
      afterEdit(w);
    });
  }

  // The tracker was re-imported (daily refresh, or by hand): bring the open dataset along, when the
  // import is newer than its last sync.
  createEffect(
    () => trackerMeta()?.importedAt ?? 0,
    (importedAt) => {
      const w = currentNow();
      if (w?.ds.link && importedAt > w.ds.link.syncedAt) void syncLink(w, 'update');
    },
    { defer: true },
  );

  // The linked player's rounds per spot, straight from the tracker (servers
  // and all) — what the point panel and the map menu list. Null until they're
  // in, or with no tracker in this browser: the rounds cell stands in then.
  const roundsPlayer = createMemo(() => {
    version();
    return current()?.ds.link?.playerId ?? '';
  });
  const roundsKey = createMemo(() => {
    version();
    const link = current()?.ds.link;
    return link ? `${link.playerId}\u0000${link.syncedAt}` : '';
  });
  // They start over, empty, with the player: a re-sync keeps the old rounds up until the new ones
  // land; another player doesn't.
  const [trackerRounds, setTrackerRounds] = createSignal<ReadonlyMap<string, PointOccurrence[]> | null>(() => {
    roundsPlayer();
    return null;
  });
  // The lookup itself: started for each player and each sync, and an answer that was overtaken is dropped.
  createEffect(
    () => roundsKey(),
    (key) => {
      const link = currentNow()?.ds.link;
      if (!key || !link) return;
      let live = true;
      void linkedRounds(link).then(
        (found) => {
          if (live) setTrackerRounds(found);
        },
        (e) => console.warn('[datasets] the tracker rounds failed to load', e),
      );
      return () => {
        live = false;
      };
    },
  );

  // ── views ──────────────────────────────────────────────────────────

  function setQuery(q: string) {
    setQueryNow(q);
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => setSearch(q), 120);
  }

  // Duplicates need a pass over every position — on big datasets that runs
  // just after the change lands, not in the same frame. Row indices go stale
  // on any row change, so the old result is dropped immediately.
  type Dupes = ReturnType<typeof duplicates>;
  const NO_DUPES: Dupes = { extras: [] as number[], members: new Set<number>() };
  // A big dataset's pass, when it's done: for which dataset and which positions.
  const [lateDupes, setLateDupes] = createSignal<{ of: Working; at: number; dupes: Dupes } | null>(null);
  // Null while a big dataset's pass is on its way. A memo, so a result for other rows is gone in the
  // same flush as the change.
  const dupesState = createMemo<Dupes | null>(() => {
    const at = posVersion();
    const w = current();
    if (!w) return NO_DUPES;
    if (w.ids.length <= CHUNKY_ROWS) return duplicates(w);
    const late = lateDupes();
    return late && late.of === w && late.at === at ? late.dupes : null;
  });
  // The big pass itself: started a moment after each change, and dropped when another change comes first.
  createEffect(
    () => {
      const at = posVersion();
      const w = current();
      return w && w.ids.length > CHUNKY_ROWS ? { w, at } : null;
    },
    (job) => {
      if (!job) return;
      const timer = setTimeout(() => setLateDupes({ of: job.w, at: job.at, dupes: duplicates(job.w) }), 150);
      return () => clearTimeout(timer);
    },
  );
  const dupes = () => dupesState() ?? NO_DUPES;
  const dupesReady = () => dupesState() !== null;

  /** The column marking rows that came from the dataset's source (tracker or sheet), or -1. */
  const sourceKeyColumn = (w: Working) => (w.ds.link ? trackerKeyColumn(w) : w.ds.sheet ? sheetKeyColumn(w) : -1);

  const counts = createMemo(() => {
    version();
    const w = current();
    if (!w) return { rows: 0, unnamed: 0, noLocation: 0, untracked: 0 };
    const nameCol = w.ds.roles.name;
    const linked = !!(w.ds.link || w.ds.sheet);
    const keyCol = sourceKeyColumn(w);
    let unnamed = 0,
      noLocation = 0,
      untracked = 0;
    for (let r = 0; r < w.ids.length; r++) {
      if (w.lat[r] !== w.lat[r]) noLocation++;
      else if (linked && (keyCol === -1 || !w.ds.cols[keyCol][r])) untracked++;
      if (nameCol === null || !w.ds.cols[nameCol][r]) unnamed++;
    }
    return { rows: w.ids.length, unnamed, noLocation, untracked };
  });

  /** The search box holding a place rather than a name — then the list ranks by distance. */
  const searchCoord = createMemo(() => coordinateQuery(search()));

  const view = createMemo(() => {
    version();
    const w = current();
    if (!w) return [] as number[];
    const f = filter();
    const near = searchCoord();
    const q = near ? '' : search().trim().toLowerCase();
    const n = w.ids.length;
    const nameCol = w.ds.roles.name;
    const dup = f === 'duplicates' ? dupes().members : null;
    const keyCol = f === 'untracked' ? sourceKeyColumn(w) : -1;
    const searchCols = nameCol !== null ? [nameCol] : w.ds.cols.map((_, i) => i);
    const out: number[] = [];
    for (let r = 0; r < n; r++) {
      if (f === 'unnamed' && nameCol !== null && w.ds.cols[nameCol][r]) continue;
      if (f === 'nolocation' && w.lat[r] === w.lat[r]) continue;
      if (dup && !dup.has(r)) continue;
      if (f === 'untracked' && (w.lat[r] !== w.lat[r] || (keyCol !== -1 && w.ds.cols[keyCol][r]))) continue;
      if (near && w.lat[r] !== w.lat[r]) continue; // nothing to measure to
      if (q) {
        let hit = false;
        for (const c of searchCols) {
          if (w.ds.cols[c][r].toLowerCase().includes(q)) {
            hit = true;
            break;
          }
        }
        if (!hit) continue;
      }
      out.push(r);
    }
    if (near) {
      // Flat-earth distance is plenty for ordering; the rows show the real one.
      const cosLat = Math.cos((near.lat * Math.PI) / 180);
      const d = new Float64Array(out.length);
      for (let i = 0; i < out.length; i++) {
        const r = out[i];
        let dx = w.lng[r] - near.lng;
        if (dx > 180) dx -= 360;
        else if (dx < -180) dx += 360;
        dx *= cosLat;
        const dy = w.lat[r] - near.lat;
        d[i] = dx * dx + dy * dy;
      }
      return nearestIndices(d, out.length, NEAREST_SHOWN).map((i) => out[i]);
    }
    if (f === 'duplicates') {
      out.sort((a, b) => w.lat[a] - w.lat[b] || w.lng[a] - w.lng[b] || a - b);
    } else if (sort() === 'name' && nameCol !== null) {
      const col = w.ds.cols[nameCol];
      const coll = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
      out.sort((a, b) => {
        const A = col[a],
          B = col[b];
        if (!A !== !B) return A ? -1 : 1;
        return coll.compare(A, B) || a - b;
      });
    }
    return out;
  });

  /** The open dataset's table — tracks in-place edits (renames, roles, columns). */
  const ds = () => {
    version();
    return current()?.ds ?? null;
  };

  const selectedRow = createMemo(() => {
    version();
    const w = current();
    const id = selectedId();
    if (!w || id === null) return -1;
    return indexOfId(w, id);
  });

  const selectedViewIndex = createMemo(() => {
    const r = selectedRow();
    return r === -1 ? -1 : view().indexOf(r);
  });

  /** The rows a bulk action on the current view would hit. */
  const bulk = createMemo(() => {
    const f = filter();
    const w = current();
    if (!w) return null;
    if (f === 'duplicates') {
      if (!dupesReady()) return null;
      const extras = dupes().extras;
      return extras.length
        ? { ids: extras.map((r) => w.ids[r]), label: `Remove ${extras.length.toLocaleString('en-US')} extra cop${extras.length === 1 ? 'y' : 'ies'}` }
        : null;
    }
    // Ranking by distance narrows nothing — every point is still listed.
    if (f === 'all' && (!search().trim() || searchCoord())) return null;
    const v = view();
    if (v.length === 0 || v.length === w.ids.length) return null;
    return { ids: v.map((r) => w.ids[r]), label: `Delete these ${v.length.toLocaleString('en-US')}` };
  });

  /**
   * Move the selection `delta` rows along the list. Answers the point that's selected after it (the
   * same one at the list's end, or with nothing listed): the caller has it without reading it back.
   */
  function stepSelection(delta: number, opts: { fly?: boolean } = {}): number | null {
    const v = view();
    const w = currentNow();
    if (!w || v.length === 0) return selectedIdNow();
    const i = selectedViewIndex();
    const next = i === -1 ? (delta > 0 ? 0 : v.length - 1) : Math.max(0, Math.min(v.length - 1, i + delta));
    const id = w.ids[v[next]];
    select(id, { fly: opts.fly ?? true });
    return id;
  }

  // Country flags/names for the rows on screen only: the list says which of its rows those are
  // (`start` to `end`), and the rows are read when the pause is over, with the dataset as it is then.
  let placeTimer: ReturnType<typeof setTimeout> | undefined;
  function requestPlaces(start: number, end: number) {
    clearTimeout(placeTimer);
    placeTimer = setTimeout(async () => {
      const w = currentNow();
      if (!w) return;
      const have = places();
      const coords: Coordinate[] = [];
      for (const r of view().slice(start, end)) {
        if (r >= w.ids.length || w.lat[r] !== w.lat[r]) continue;
        if (!have.has(placeKey(w.lat[r], w.lng[r]))) coords.push({ lat: w.lat[r], lng: w.lng[r] });
      }
      if (coords.length === 0) return;
      try {
        const found = await identifyLocationsBatch(coords);
        setPlaces((prev) => {
          const next = new Map(prev);
          for (const [k, v] of found) next.set(k, v);
          return next;
        });
      } catch (e) {
        console.warn('[datasets] the places failed to load', e);
      }
    }, 80);
  }

  // The two pauses read the list and write the search: neither outlives the page. (A save that's
  // waiting does: the page asks for it as it goes, flushSaves.)
  onCleanup(() => {
    clearTimeout(placeTimer);
    clearTimeout(searchTimer);
  });

  function placeOf(lat: number, lng: number): LocationInfo | null | undefined {
    if (lat !== lat) return null;
    return places().get(placeKey(lat, lng));
  }

  return {
    // state
    index,
    current,
    ds,
    version,
    posVersion,
    opening,
    busy,
    saveState,
    selectedId,
    selectedRow,
    query,
    filter,
    sort,
    columnsOpen,
    lastImport,
    toast,
    searchCoord,
    legacy,
    legacyOpen,
    linkOpen,
    syncing,
    trackerRounds,
    nameField,
    addField,
    fly,
    fitBounds,
    renaming,
    counts,
    dupes,
    dupesReady,
    view,
    selectedViewIndex,
    bulk,
    // setters
    setFilter,
    setSort,
    setQuery,
    setColumnsOpen,
    setMapZoom,
    setLegacyOpen,
    setLinkOpen,
    setLastImport,
    setToast,
    setRenaming,
    sheetLinkOpen,
    setSheetLinkOpen,
    sheetBusy,
    importSheet,
    unlinkSheet,
    refreshSheetNow: () => {
      const w = currentNow();
      if (w) void refreshSheet(w, 'manual');
    },
    // actions
    bindLayer,
    init,
    open,
    copyLegacy,
    copyAllLegacy,
    linkPlayer,
    unlinkPlayer,
    syncNow: () => {
      const w = currentNow();
      if (w) void syncLink(w, 'manual');
    },
    createEmpty,
    rename,
    duplicate,
    exportCsv,
    removeDataset,
    importSource,
    importPoints,
    mergeInto,
    pasteText,
    select,
    editCell,
    setName,
    moveTo,
    addPointAt,
    addPoints,
    deletePoints,
    reorderPoint,
    canReorder,
    changeRoles,
    renameColumn,
    undo,
    flushSaves,
    stepSelection,
    requestPlaces,
    placeOf,
    fitTo,
  };
}

export type DatasetEditor = ReturnType<typeof createDatasetEditor>;
