/**
 * Lab setups — named, switchable Analysis Lab states ("one per TPG").
 *
 * A setup is not a document that gets copied in and out of the page: each one
 * OWNS its own storage slots (targets, scoring + rules, picker selections, the
 * roster record), and the page simply mounts against the active setup's slots.
 * Switching remounts the page, so every existing load path runs exactly as on
 * a fresh visit and in-flight work from the old setup can only ever land in
 * the old setup's slots.
 *
 * The original single-setup state IS the "default" setup — its slots keep the
 * pre-setups key names, so nothing migrates. New setups get `@<id>` keys.
 *
 * Adding per-setup state later: derive its key from `setupPrefix(id)` and add
 * it to `ownedLocalKeys` — that one list drives duplicate and delete.
 *
 * The active setup is per TAB (sessionStorage) — two tabs on different setups
 * never write each other's slots. New tabs open the last-used one.
 */
import { createSignal } from 'solid-js';
import { kvGet, kvSet, kvRemove } from '@tpg-kit/browser/storage';

export type SetupMode = 'closest' | 'midpoint';

/** Last-known one-liner for the switcher — written by the page while the setup is open. */
export interface LabSetupSummary {
  mode: SetupMode;
  target: string;
  data: string;
  /** The linked game's name — the auto-name until the user renames. */
  game?: string;
}

export interface LabSetupMeta {
  id: string;
  /** User-given name; empty = auto (the linked game, else "Setup <seq>"). */
  name: string;
  /** Creation number — the stable fallback name, never reused or renumbered. */
  seq?: number;
  createdAt: number;
  usedAt: number;
  summary?: LabSetupSummary;
}

/** How the page was entered — drives the setup panel's opening choreography. */
export type SetupEntry = 'load' | 'switch' | 'new' | 'duplicate';

export const DEFAULT_SETUP_ID = 'default';
const INDEX_KEY = 'tpg_labs_analysis_setups';
const LAST_KEY = 'tpg_labs_analysis_last';
const TAB_KEY = 'tpg_labs_analysis_active';

// ── key derivation: the one place a setup's slots are named ──

export const setupPrefix = (id: string) => (id === DEFAULT_SETUP_ID ? 'tpg_labs_analysis' : `tpg_labs_analysis@${id}`);

/** DataSourcePicker storageKey (→ tpg_selection_<key>, tpg_csv_<key>). */
export const pickerKey = (id: string, list: 'a' | 'b') => {
  const base = id === DEFAULT_SETUP_ID ? 'labs_analysis' : `labs_analysis@${id}`;
  return list === 'a' ? `${base}_dataset` : `${base}_dataset_b`;
};

/** The roster lives in IndexedDB — the one bulky thing a setup owns. */
export const rosterKvKey = (id: string) => `labs_analysis_roster:${id}`;
/** Pre-setups roster slot (localStorage) — read once, then moved to IndexedDB. */
export const LEGACY_ROSTER_KEY = 'tpg_labs_analysis_roster';

/** Every localStorage key a setup owns. */
export function ownedLocalKeys(id: string): string[] {
  const p = setupPrefix(id);
  const keys = [`${p}_targets`, `${p}_target_mode`, `${p}_target_prov`, `${p}_setup`, `${p}_hidden`];
  for (const list of ['a', 'b'] as const) {
    keys.push(`tpg_selection_${pickerKey(id, list)}`, `tpg_csv_${pickerKey(id, list)}`);
  }
  if (id === DEFAULT_SETUP_ID) keys.push(LEGACY_ROSTER_KEY);
  return keys;
}

// ── fail-soft storage ──

function lsGet(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function lsSet(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch (e) {
    console.warn('[analysis] setup storage write failed:', key, e);
  }
}
function lsRemove(key: string) {
  try {
    localStorage.removeItem(key);
  } catch {}
}
function ssGet(key: string): string | null {
  try {
    return sessionStorage.getItem(key);
  } catch {
    return null;
  }
}
function ssSet(key: string, value: string) {
  try {
    sessionStorage.setItem(key, value);
  } catch {}
}

// ── the index ──

function defaultIndex(): LabSetupMeta[] {
  const now = Date.now();
  return [{ id: DEFAULT_SETUP_ID, name: '', seq: 1, createdAt: now, usedAt: now }];
}

export function readIndex(): LabSetupMeta[] {
  try {
    const data = JSON.parse(lsGet(INDEX_KEY) ?? 'null');
    if (Array.isArray(data)) {
      const list = data
        .filter((s): s is LabSetupMeta => !!s && typeof s === 'object' && typeof s.id === 'string')
        .map((s) => ({ ...s, name: typeof s.name === 'string' ? s.name : '' }));
      // Entries missing a number get one in creation order.
      let max = Math.max(0, ...list.map((s) => s.seq ?? 0));
      [...list]
        .sort((a, b) => a.createdAt - b.createdAt)
        .forEach((s) => {
          if (!s.seq) s.seq = ++max;
        });
      if (list.length) return list;
    }
  } catch {}
  return defaultIndex();
}

const nextSeq = (list: LabSetupMeta[]) => Math.max(0, ...list.map((s) => s.seq ?? 0)) + 1;

// The index and the active setup are plain values, current as soon as an action returns, and each has
// a signal that carries it to the page (which shows it at Solid's next flush). The actions decide from
// the plain values: a signal read straight after a write would still give the one before.
let index = readIndex();
const [setupsSig, setSetupsSig] = createSignal<LabSetupMeta[]>(index);
/** All setups, most recently used first. */
export const setups = () => [...setupsSig()].sort((a, b) => b.usedAt - a.usedAt);

function setIndex(next: LabSetupMeta[]) {
  index = next;
  setSetupsSig(next);
}

/** Read-modify-write against STORAGE, not memory — another tab may have written. */
function mutateIndex(fn: (list: LabSetupMeta[]) => LabSetupMeta[]) {
  const next = fn(readIndex());
  lsSet(INDEX_KEY, JSON.stringify(next));
  setIndex(next);
}

if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => {
    if (e.key === INDEX_KEY) setIndex(readIndex());
  });
}

function initialActive(): string {
  const list = readIndex();
  const ids = new Set(list.map((s) => s.id));
  const tab = ssGet(TAB_KEY);
  if (tab && ids.has(tab)) return tab;
  const last = lsGet(LAST_KEY);
  if (last && ids.has(last)) return last;
  return [...list].sort((a, b) => b.usedAt - a.usedAt)[0].id;
}

let active = initialActive();
const [activeId, setActiveId] = createSignal(active);
export const activeSetupId = activeId;

let entry: SetupEntry = 'load';
/** How this mount was entered — consumed once per mount, so a later route
 *  visit reads as a plain page load again. */
export function takeSetupEntry(): SetupEntry {
  const e = entry;
  entry = 'load';
  return e;
}

export function displayName(meta: LabSetupMeta | undefined): string {
  if (!meta) return 'Setup';
  return meta.name.trim() || meta.summary?.game || `Setup ${meta.seq ?? 1}`;
}

/** Header label — a lone, never-named setup stays plain "Setup". */
export function headerName(meta: LabSetupMeta | undefined, count: number): string {
  if (!meta) return 'Setup';
  if (count <= 1 && !meta.name.trim()) return 'Setup';
  return displayName(meta);
}

export const activeSetup = () => setupsSig().find((s) => s.id === activeId());

function newId(): string {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

/** Strictly increasing "last used" stamp — same-millisecond switches still order. */
const nextStamp = (list: LabSetupMeta[]) => Math.max(Date.now(), ...list.map((s) => s.usedAt + 1));

function activate(id: string, how: SetupEntry) {
  ssSet(TAB_KEY, id);
  lsSet(LAST_KEY, id);
  mutateIndex((list) => {
    const at = nextStamp(list);
    return list.map((s) => (s.id === id ? { ...s, usedAt: at } : s));
  });
  entry = how;
  active = id;
  setActiveId(id);
}

// ── actions ──

export function switchSetup(id: string) {
  if (id === active) return;
  if (!readIndex().some((s) => s.id === id)) return;
  activate(id, 'switch');
}

export function createSetup(): string {
  const id = newId();
  const now = Date.now();
  mutateIndex((list) => [...list, { id, name: '', seq: nextSeq(list), createdAt: now, usedAt: now }]);
  activate(id, 'new');
  return id;
}

/** Copy every slot of `fromId` into a fresh setup and switch to it. */
export async function duplicateSetup(fromId: string): Promise<string | null> {
  const src = readIndex().find((s) => s.id === fromId);
  if (!src) return null;
  const id = newId();
  const fromKeys = ownedLocalKeys(fromId).filter((k) => k !== LEGACY_ROSTER_KEY);
  const toKeys = ownedLocalKeys(id);
  fromKeys.forEach((k, i) => {
    const v = lsGet(k);
    if (v !== null) lsSet(toKeys[i], v);
  });
  const roster = await kvGet<unknown>(rosterKvKey(fromId));
  const legacy = roster == null && fromId === DEFAULT_SETUP_ID ? lsGet(LEGACY_ROSTER_KEY) : null;
  if (roster != null) await kvSet(rosterKvKey(id), roster);
  else if (legacy) {
    try {
      await kvSet(rosterKvKey(id), JSON.parse(legacy));
    } catch {}
  }
  const now = Date.now();
  // An auto-named source stays auto: the copy follows its OWN game once the
  // user points it elsewhere (the usual reason to duplicate).
  const name = src.name.trim() ? `${src.name.trim()} (copy)` : '';
  mutateIndex((list) => [...list, { id, name, seq: nextSeq(list), createdAt: now, usedAt: now, summary: src.summary }]);
  activate(id, 'duplicate');
  return id;
}

export function renameSetup(id: string, name: string) {
  mutateIndex((list) => list.map((s) => (s.id === id ? { ...s, name: name.trim() } : s)));
}

/** Delete a setup and its slots. The last remaining setup can't be deleted. */
export function deleteSetup(id: string) {
  const list = readIndex();
  if (list.length <= 1 || !list.some((s) => s.id === id)) return;
  // Leave first: from here the active setup is the next one. The page mounted on this one is taken
  // down at Solid's next flush, after the slots below are gone, and nothing of it runs before then
  // (this function doesn't yield), so nothing it still holds is written back.
  if (active === id) {
    const next = [...list].filter((s) => s.id !== id).sort((a, b) => b.usedAt - a.usedAt)[0];
    activate(next.id, 'switch');
  }
  for (const k of ownedLocalKeys(id)) lsRemove(k);
  void kvRemove(rosterKvKey(id));
  mutateIndex((l) => l.filter((s) => s.id !== id));
}

/** Called from the page's effect, with the index as it is now (the plain value, so the effect
 *  doesn't follow its own write). Unknown ids (just deleted) are ignored. */
export function updateSetupSummary(id: string, summary: LabSetupSummary) {
  const meta = index.find((s) => s.id === id);
  if (!meta) return;
  const cur = meta.summary;
  if (cur && cur.mode === summary.mode && cur.target === summary.target && cur.data === summary.data && cur.game === summary.game) return;
  mutateIndex((list) => list.map((s) => (s.id === id ? { ...s, summary } : s)));
}

// ── per-setup scoring + rules (the `_setup` slot) ──

export interface SetupPolygon {
  /** My Maps URL — uploaded polygon files don't persist (same as a reload). */
  url: string | null;
  mode: 'inside' | 'outside';
}

export interface SetupRules {
  mode: SetupMode;
  antipodeRadius: number;
  midMinPairKm: number;
  /** Undefined = never recorded (pre-setups state) — the global filter stands. */
  polygon?: SetupPolygon;
}

export function readSetupRules(id: string): Partial<SetupRules> | null {
  try {
    const data = JSON.parse(lsGet(`${setupPrefix(id)}_setup`) ?? 'null');
    return data && typeof data === 'object' ? data : null;
  } catch {
    return null;
  }
}

export function writeSetupRules(id: string, rules: SetupRules) {
  lsSet(`${setupPrefix(id)}_setup`, JSON.stringify(rules));
}

// ── a shared link waiting for the setup it opens in ──

let queuedShare: unknown = null;
export function queueForNextMount(payload: unknown) {
  queuedShare = payload;
}
export function takeQueued<T>(): T | null {
  const q = queuedShare as T | null;
  queuedShare = null;
  return q;
}

/** Test hook — re-read storage as a fresh page load would. */
export function __resetForTests() {
  setIndex(readIndex());
  active = initialActive();
  setActiveId(active);
  entry = 'load';
  queuedShare = null;
}
