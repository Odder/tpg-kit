// The tools' Storage tab rules, as fixture manifests carry them: the recorded list's other nine
// entries, word for word, each with the order of its place in that list. storage-rules.test.ts
// assembles them with the shell's own and checks the recorded list comes back.

import type { ToolStorageRule } from './types';

export const TOOL_STORAGE_RULES: { id: string; rules: ToolStorageRule[] }[] = [
  {
    id: 'proximity',
    rules: [
      {
        // Before 'targets' and 'layout': the lab's per-setup target keys and
        // picker selections would otherwise scatter across those buckets.
        id: 'labs-analysis',
        order: 30,
        label: 'Analysis Lab',
        description: 'Your Analysis Lab setups — targets, rules, dataset picks and uploaded CSVs per setup. Rosters live in IndexedDB.',
        reclaimable: false,
        test: (k) => k.startsWith('tpg_labs_analysis') || k.startsWith('tpg_selection_labs_analysis') || k.startsWith('tpg_csv_labs_analysis'),
      },
      {
        id: 'closest',
        order: 70,
        label: 'Closest players & groups',
        description: 'Imported players, groups and antipode settings for the Closest tools.',
        reclaimable: false,
        test: (k) => k.startsWith('tpg_closest_players') || k.startsWith('tpg_closest_groups') || k === 'tpg_closest_my_group' || k === 'tpg_closest_antipode',
      },
      {
        id: 'midpoint',
        order: 80,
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
    ],
  },
  {
    id: 'host',
    rules: [
      {
        id: 'host',
        order: 60,
        label: 'Host',
        // Contexts live in IndexedDB (the host database, `tpg-host`); these keys
        // are small markers (which context a browser last opened, the storage
        // version) and copies left over from before the host database.
        description: 'Host markers and older copies of host data. Your contexts themselves are stored in IndexedDB.',
        reclaimable: false,
        test: (k) => k.startsWith('tpg_host'),
      },
    ],
  },
  {
    id: 'mystery',
    rules: [
      {
        id: 'mystery',
        order: 90,
        label: 'Mystery game',
        description: 'Players, submissions and collection for the Mystery mode.',
        reclaimable: false,
        test: (k) => k.startsWith('tpg_mystery_'),
      },
    ],
  },
  {
    id: 'worldcup',
    rules: [
      {
        id: 'worldcup',
        order: 100,
        label: 'World Cup',
        description: 'World Cup simulation settings and player overrides.',
        reclaimable: false,
        test: (k) => k.startsWith('tpg_wc_'),
      },
    ],
  },
  {
    id: 'tournament',
    rules: [
      {
        id: 'tournament',
        order: 110,
        label: 'Tournament',
        description: 'Which season the bracket page opens on, and its analysis settings.',
        reclaimable: false,
        test: (k) => k.startsWith('tpg_tt_'),
      },
    ],
  },
  {
    id: 'tracker',
    rules: [
      {
        id: 'connections',
        order: 130,
        label: 'Tracker connections',
        description: 'Your own list of players, plus the radius, minimum points and view for the Connections page.',
        reclaimable: false,
        test: (k) => k.startsWith('tpg_connections_'),
      },
    ],
  },
  {
    id: 'pinpoint',
    rules: [
      {
        id: 'pinpoint',
        order: 150,
        label: 'Pinpoint',
        description: 'Saved camera/lens presets and per-camera lens calibrations (FOV, distortion).',
        reclaimable: false,
        test: (k) => k.startsWith('tpg_pinpoint_'),
      },
    ],
  },
];
