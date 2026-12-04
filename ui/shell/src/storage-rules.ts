// The Storage tab's categories (D47): the shell's own, plus each tool's from its manifest.
//
// scanStorage(rules) (@tpg-kit/browser/storage) tries the rules in order and the first match wins,
// and the order matters: labs-analysis before csv and layout, targets before host and midpoint
// (tpg_host_targets, tpg_midpoint_targets), map-display before settings (so tpg_map_theme* lands in
// "Map & display", a quirk kept). So every rule carries a numeric `order`, and assembleStorageRules
// sorts them by it, keeping the given order among equals: the shell's rules first, then each tool's
// in the site's tool order. The orders are the rules' positions in the list, times ten.
//
// The shell's rules, each with its `order`, are the site-wide categories: the Games cache, the old
// dev mocks, the targets
// (closest, midpoint, host and the recents), the CSV editor's datasets, the tracker, the sign-in,
// the map, the remembered panels and the settings. The tools contribute the rest (proximity's
// labs-analysis, closest and midpoint; host; worldcup; tournament; the tracker tool's connections;
// pinpoint; mystery).

import type { StorageRule } from '@tpg-kit/browser/storage';
import type { ToolStorageRule } from './types';

/** The shell's own rules, in order. */
export const SHELL_STORAGE_RULES: readonly ToolStorageRule[] = [
  {
    id: 'games-cache',
    order: 10,
    label: 'Games cache',
    description: 'Cached game & season data from the official API. Refetched automatically when needed.',
    reclaimable: true,
    test: (k) => k.startsWith('tpg_games_cache_'),
  },
  {
    id: 'dev-mock',
    order: 20,
    label: 'Dev mock data',
    description: 'Local stand-ins used in development (leaderboards, community, short links).',
    reclaimable: true,
    test: (k) => k.endsWith('_mock'),
  },
  {
    id: 'targets',
    order: 40,
    label: 'Targets',
    description: 'Your target lists and modes for Closest, Midpoint and Host, plus recent target history.',
    reclaimable: false,
    test: (k) =>
      /^tpg_(closest|midpoint|host)_targets$/.test(k) ||
      /_target_mode$/.test(k) ||
      k === 'tpg_target_history' ||
      k === 'tpg_cities_target' ||
      // legacy
      k === 'tpg_target_coords' ||
      k === 'tpg_targets' ||
      k === 'tpg_closest_line_end',
  },
  {
    id: 'csv',
    order: 50,
    label: 'CSV files',
    description: 'Saved CSV datasets and the editor’s open files. These are your own uploaded data.',
    reclaimable: false,
    test: (k) =>
      k === 'tpg_editor_files' || k === 'tpg_editor_active' || k.startsWith('tpg_csv_') || k.startsWith('tpg_datasets') || k.startsWith('tpg_dataset:'),
  },
  {
    id: 'tracker',
    order: 120,
    label: 'Tracker',
    description: 'Tracker import URL, exclusions and the game registry.',
    reclaimable: false,
    test: (k) => k.startsWith('tpg_tracker_') || k === 'tpg_official_excluded_games' || k === 'tpg_game_registry',
  },
  {
    id: 'community',
    order: 140,
    label: 'Sign-in & community',
    description: 'Your Discord session and community CSV links. Clearing signs you out.',
    reclaimable: false,
    test: (k) => k.startsWith('tpg_community_') || k.startsWith('tpg_pkce_'),
  },
  {
    id: 'map-display',
    order: 160,
    label: 'Map & display',
    description: 'Map projection, tile style, saved view and per-tool display toggles.',
    reclaimable: false,
    test: (k) => k.startsWith('tpg_map_') || k === 'tpg_import_view' || k.startsWith('closest_'),
  },
  {
    id: 'layout',
    order: 170,
    label: 'Panels & layout',
    description: 'Remembered collapse/expand states for cards, sidebars and panels.',
    reclaimable: true,
    test: (k) => k.startsWith('tpg_collapse_') || k.startsWith('tpg_sidebar_') || k.startsWith('tpg_lb_height_') || k.startsWith('tpg_selection_'),
  },
  {
    id: 'settings',
    order: 180,
    label: 'Settings & appearance',
    description: 'Your global preferences, map styling and any feature-flag overrides.',
    reclaimable: false,
    test: (k) => k === 'tpg_settings' || k === 'tpg_flags' || k.startsWith('tpg_force_wasm') || k.startsWith('tpg_map_theme'),
  },
];

/** A tool's rule, as the registry collects it. */
export interface ContributedStorageRule {
  toolId: string;
  rule: ToolStorageRule;
}

/**
 * The rules scanStorage takes: the shell's and the tools', sorted by `order` (lowest first). Among
 * equal orders the shell's come first, then the tools' as given (the site's tool order).
 */
export function assembleStorageRules(contributed: readonly ContributedStorageRule[]): StorageRule[] {
  const all = [...SHELL_STORAGE_RULES, ...contributed.map((c) => c.rule)];
  // Array.prototype.sort is stable, so equal orders keep this order.
  return all.sort((a, b) => a.order - b.order);
}
