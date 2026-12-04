// The Storage tab's rules the inventory cases were recorded with, exported and typed StorageRule. The
// list comes in to scanStorage(rules); the shell builds it. A copy of @tpg-kit/browser's
// src/storage/storage-rules.test-utils.ts (only this import's path differs): storage-rules.test.ts
// checks the shell assembles this list.

import type { StorageRule } from '@tpg-kit/browser/storage';

export const RULES: StorageRule[] = [
  {
    id: 'games-cache',
    label: 'Games cache',
    description: 'Cached game & season data from the official API. Refetched automatically when needed.',
    reclaimable: true,
    test: (k) => k.startsWith('tpg_games_cache_'),
  },
  {
    id: 'dev-mock',
    label: 'Dev mock data',
    description: 'Local stand-ins used in development (leaderboards, community, short links).',
    reclaimable: true,
    test: (k) => k.endsWith('_mock'),
  },
  {
    // Before 'targets' and 'layout': the lab's per-setup target keys and
    // picker selections would otherwise scatter across those buckets.
    id: 'labs-analysis',
    label: 'Analysis Lab',
    description: 'Your Analysis Lab setups — targets, rules, dataset picks and uploaded CSVs per setup. Rosters live in IndexedDB.',
    reclaimable: false,
    test: (k) => k.startsWith('tpg_labs_analysis') || k.startsWith('tpg_selection_labs_analysis') || k.startsWith('tpg_csv_labs_analysis'),
  },
  {
    id: 'targets',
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
    label: 'CSV files',
    description: 'Saved CSV datasets and the editor’s open files. These are your own uploaded data.',
    reclaimable: false,
    test: (k) =>
      k === 'tpg_editor_files' || k === 'tpg_editor_active' || k.startsWith('tpg_csv_') || k.startsWith('tpg_datasets') || k.startsWith('tpg_dataset:'),
  },
  {
    id: 'host',
    label: 'Host',
    // Contexts live in IndexedDB (the host database, `tpg-host`); these keys
    // are small markers (which context a browser last opened, the storage
    // version) and copies left over from before the host database.
    description: 'Host markers and older copies of host data. Your contexts themselves are stored in IndexedDB.',
    reclaimable: false,
    test: (k) => k.startsWith('tpg_host'),
  },
  {
    id: 'closest',
    label: 'Closest players & groups',
    description: 'Imported players, groups and antipode settings for the Closest tools.',
    reclaimable: false,
    test: (k) => k.startsWith('tpg_closest_players') || k.startsWith('tpg_closest_groups') || k === 'tpg_closest_my_group' || k === 'tpg_closest_antipode',
  },
  {
    id: 'midpoint',
    label: 'Midpoint analysis',
    description: 'Team comparisons, list names, layer and contour settings for the Midpoint tools.',
    reclaimable: false,
    test: (k) =>
      k === 'tpg_compare_teams' ||
      k === 'tpg_list_a_name' ||
      k === 'tpg_list_b_name' ||
      k.startsWith('tpg_midpoint_') ||
      k.startsWith('analysis_') ||
      k.startsWith('contours_') ||
      k.startsWith('egg_'),
  },
  {
    id: 'mystery',
    label: 'Mystery game',
    description: 'Players, submissions and collection for the Mystery mode.',
    reclaimable: false,
    test: (k) => k.startsWith('tpg_mystery_'),
  },
  {
    id: 'worldcup',
    label: 'World Cup',
    description: 'World Cup simulation settings and player overrides.',
    reclaimable: false,
    test: (k) => k.startsWith('tpg_wc_'),
  },
  {
    id: 'tournament',
    label: 'Tournament',
    description: 'Which season the bracket page opens on, and its analysis settings.',
    reclaimable: false,
    test: (k) => k.startsWith('tpg_tt_'),
  },
  {
    id: 'tracker',
    label: 'Tracker',
    description: 'Tracker import URL, exclusions and the game registry.',
    reclaimable: false,
    test: (k) => k.startsWith('tpg_tracker_') || k === 'tpg_official_excluded_games' || k === 'tpg_game_registry',
  },
  {
    id: 'connections',
    label: 'Tracker connections',
    description: 'Your own list of players, plus the radius, minimum points and view for the Connections page.',
    reclaimable: false,
    test: (k) => k.startsWith('tpg_connections_'),
  },
  {
    id: 'community',
    label: 'Sign-in & community',
    description: 'Your Discord session and community CSV links. Clearing signs you out.',
    reclaimable: false,
    test: (k) => k.startsWith('tpg_community_') || k.startsWith('tpg_pkce_'),
  },
  {
    id: 'pinpoint',
    label: 'Pinpoint',
    description: 'Saved camera/lens presets and per-camera lens calibrations (FOV, distortion).',
    reclaimable: false,
    test: (k) => k.startsWith('tpg_pinpoint_'),
  },
  {
    id: 'map-display',
    label: 'Map & display',
    description: 'Map projection, tile style, saved view and per-tool display toggles.',
    reclaimable: false,
    test: (k) => k.startsWith('tpg_map_') || k === 'tpg_import_view' || k.startsWith('closest_'),
  },
  {
    id: 'layout',
    label: 'Panels & layout',
    description: 'Remembered collapse/expand states for cards, sidebars and panels.',
    reclaimable: true,
    test: (k) => k.startsWith('tpg_collapse_') || k.startsWith('tpg_sidebar_') || k.startsWith('tpg_lb_height_') || k.startsWith('tpg_selection_'),
  },
  {
    id: 'settings',
    label: 'Settings & appearance',
    description: 'Your global preferences, map styling and any feature-flag overrides.',
    reclaimable: false,
    test: (k) => k === 'tpg_settings' || k === 'tpg_flags' || k.startsWith('tpg_force_wasm') || k.startsWith('tpg_map_theme'),
  },
];
