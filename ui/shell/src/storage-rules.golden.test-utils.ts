// The Storage tab's equivalence cases, from @tpg-kit/browser: its
// src/storage/inventory.golden.test-utils.ts (from `export interface InventoryModule` on, word for word)
// and the helpers it takes from its src/golden.test-utils.ts (canon, digest, rng, MemoryStorage,
// installLocal, clearPlatform, word for word but for clearPlatform's two IndexedDB lines, which this
// package has no use for). Their corpora were recorded with the recorded rules
// (storage-rules.test-utils.ts), so the digests in storage-rules.test.ts are those of that list.

import { createHash } from 'node:crypto';

type Hash = ReturnType<typeof createHash>;
const letters = (hex: string) => hex.replace(/[0-9a-f]/g, (c) => 'abcdefghijklmnop'[Number.parseInt(c, 16)]);
const finish = (h: Hash) => letters(h.digest('hex'));
export const digest = (text: string): string => finish(createHash('sha256').update(text));

const hex = (u8: Uint8Array) => Array.from(u8, (b) => b.toString(16).padStart(2, '0')).join('');
const bits = (n: number) => {
  const view = new DataView(new ArrayBuffer(8));
  view.setFloat64(0, n);
  return hex(new Uint8Array(view.buffer));
};

/**
 * A bit-exact, order-keeping text for a value: every number as its IEEE-754 bits, a typed array by
 * its type and bytes, an object in its own key order (an own key holding undefined is written, so
 * `{ lat: undefined }` and `{}` differ), Maps and Sets in their order, an Error by name and message.
 */
export function canon(v: unknown): string {
  if (v === null) return 'null';
  if (v === undefined) return 'undef';
  if (typeof v === 'number') return `n:${bits(v)}`;
  if (typeof v === 'string') return `s:${JSON.stringify(v)}`;
  if (typeof v === 'boolean') return `b:${v}`;
  if (typeof v === 'bigint') return `i:${v}`;
  if (ArrayBuffer.isView(v)) {
    const bytes = new Uint8Array(v.buffer, v.byteOffset, v.byteLength);
    return `${v.constructor.name}#${v.byteLength}:${createHash('sha256').update(bytes).digest('hex')}`;
  }
  if (v instanceof ArrayBuffer) return `ArrayBuffer#${v.byteLength}:${createHash('sha256').update(new Uint8Array(v)).digest('hex')}`;
  if (Array.isArray(v)) return `[${v.map(canon).join(',')}]`;
  if (v instanceof Map) return `Map{${[...v].map(([k, x]) => `${canon(k)}=>${canon(x)}`).join(',')}}`;
  if (v instanceof Set) return `Set{${[...v].map(canon).join(',')}}`;
  if (v instanceof Date) return `Date(${bits(v.getTime())})`;
  if (v instanceof Error) return `Error(${JSON.stringify(v.name)},${JSON.stringify(v.message)})`;
  if (typeof v === 'object') {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o)
      .map((k) => `${JSON.stringify(k)}:${canon(o[k])}`)
      .join(',')}}`;
  }
  return `?${typeof v}`;
}

/** mulberry32: a small seeded generator. */
export function rng(seed: number): () => number {
  let s = seed;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * localStorage as a Map (insertion-ordered). `failIf` makes
 * setItem throw, as a full quota does.
 */
export class MemoryStorage {
  readonly map = new Map<string, string>();
  constructor(private readonly failIf: (key: string, value: string) => boolean = () => false) {}
  get length(): number {
    return this.map.size;
  }
  key(i: number): string | null {
    return [...this.map.keys()][i] ?? null;
  }
  getItem(k: string): string | null {
    return this.map.has(k) ? (this.map.get(k) as string) : null;
  }
  setItem(k: string, v: string): void {
    const value = String(v);
    if (this.failIf(k, value)) throw new Error('QuotaExceededError');
    this.map.set(k, value);
  }
  removeItem(k: string): void {
    this.map.delete(k);
  }
  clear(): void {
    this.map.clear();
  }
}

type Globals = { indexedDB?: unknown; IDBKeyRange?: unknown; localStorage?: unknown };
const g = globalThis as Globals;

/** Remove every storage global (call before installing, and after each case). */
export function clearPlatform(): void {
  delete g.localStorage;
}

export function installLocal(failIf?: (key: string, value: string) => boolean): MemoryStorage {
  const storage = new MemoryStorage(failIf);
  Object.defineProperty(g, 'localStorage', { configurable: true, writable: true, value: storage });
  return storage;
}

export interface InventoryModule {
  /** scanStorage() bound to a list of rules. */
  scan(): unknown;
  clearKeys(keys: string[]): number;
  formatBytes(bytes: number): string;
}

export const INVENTORY_SEEDS = Array.from({ length: 25 }, (_, i) => 2001 + i * 13);

// The keys and prefixes the recorded rules test for, and their neighbours.
const KNOWN = [
  'tpg_games_cache_',
  'x_mock',
  'tpg_leaderboards_mock',
  'tpg_labs_analysis',
  'tpg_labs_analysis_setups',
  'tpg_selection_labs_analysis_a',
  'tpg_csv_labs_analysis_b',
  'tpg_closest_targets',
  'tpg_midpoint_targets',
  'tpg_host_targets',
  'tpg_host_target_mode',
  'tpg_closest_target_mode',
  'tpg_target_history',
  'tpg_cities_target',
  'tpg_target_coords',
  'tpg_targets',
  'tpg_closest_line_end',
  'tpg_editor_files',
  'tpg_editor_active',
  'tpg_csv_',
  'tpg_datasets_index',
  'tpg_datasets_legacy',
  'tpg_dataset:abc',
  'tpg_host',
  'tpg_host_v2',
  'tpg_closest_players',
  'tpg_closest_groups',
  'tpg_closest_my_group',
  'tpg_closest_antipode',
  'tpg_compare_teams',
  'tpg_list_a_name',
  'tpg_list_b_name',
  'tpg_midpoint_x',
  'analysis_y',
  'contours_z',
  'egg_w',
  'tpg_mystery_a',
  'tpg_wc_player_overrides',
  'tpg_tt_season',
  'tpg_tracker_sheet_url',
  'tpg_official_excluded_games',
  'tpg_game_registry',
  'tpg_connections_radius',
  'tpg_community_token',
  'tpg_pkce_verifier',
  'tpg_pinpoint_lens_profiles',
  'tpg_map_style',
  'tpg_import_view',
  'closest_show',
  'tpg_collapse_a',
  'tpg_sidebar_b',
  'tpg_lb_height_c',
  'tpg_selection_d',
  'tpg_settings',
  'tpg_flags',
  'tpg_force_wasm',
  'tpg_map_theme',
  'tpg_map_theme_x',
  'tpg_force_wasm_mock',
];
const NEAR = ['tpg_target_mode', 'target_mode', 'tpg_mock', 'mock', 'tpg_closest', 'tpg_hos', 'TPG_SETTINGS', 'tpg_settings ', 'unknown', 'a', ''];

function corpus(seed: number): Array<[string, string]> {
  const r = rng(seed);
  const pick = <T>(xs: readonly T[]) => xs[Math.floor(r() * xs.length)];
  const out = new Map<string, string>();
  const count = 5 + Math.floor(r() * 40);
  for (let i = 0; i < count; i++) {
    const base = r() < 0.8 ? pick(KNOWN) : pick(NEAR);
    const key = r() < 0.3 ? `${base}${Math.floor(r() * 50)}` : r() < 0.1 ? `${base}_mock` : base;
    const len = Math.floor(r() ** 3 * 6000);
    out.set(key, (r() < 0.2 ? 'é' : 'v').repeat(len));
  }
  return [...out];
}

/** One corpus: the report, then clearKeys over a seeded pick of its keys (plus a missing one), then the report again. */
export function inventoryCase(mod: InventoryModule, seed: number): string {
  const storage = installLocal();
  try {
    for (const [k, v] of corpus(seed)) storage.setItem(k, v);
    const lines = [`report ${canon(mod.scan())}`];
    const r = rng(seed + 1);
    const keys = [...storage.map.keys()].filter(() => r() < 0.4).concat(['never-stored']);
    lines.push(`clear ${canon(keys)} -> ${mod.clearKeys(keys)}`);
    lines.push(`left ${canon([...storage.map.keys()])}`);
    lines.push(`report ${canon(mod.scan())}`);
    return lines.join('\n');
  } finally {
    clearPlatform();
  }
}

export function formatBytesCase(mod: InventoryModule): string {
  const r = rng(77);
  const sizes = [0, 1, 1023, 1024, 1025, 10239, 10240, 10241, 1048575, 1048576, 1048577, 5 * 1024 * 1024, 123456789];
  for (let i = 0; i < 200; i++) sizes.push(Math.floor(r() ** 4 * 2e8));
  return sizes.map((b) => `${b} ${mod.formatBytes(b)}`).join('\n');
}
