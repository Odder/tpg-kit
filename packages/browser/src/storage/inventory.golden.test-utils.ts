// The inventory cases: seeded localStorage contents (every key and prefix the rules in
// storage-rules.test-utils.ts name, with near misses and unknown keys), the report scanStorage makes of
// them with that list passed in, what clearKeys frees, and formatBytes across its thresholds.
// golden.test-utils.ts says how the digests were taken.

import { canon, clearPlatform, installLocal, rng } from '../golden.test-utils';

export interface InventoryModule {
  /** scanStorage() bound to the rules in storage-rules.test-utils.ts. */
  scan(): unknown;
  clearKeys(keys: string[]): number;
  formatBytes(bytes: number): string;
}

export const INVENTORY_SEEDS = Array.from({ length: 25 }, (_, i) => 2001 + i * 13);

// The keys and prefixes the rules test for, and their neighbours.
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
