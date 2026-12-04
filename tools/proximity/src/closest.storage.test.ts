// The classic Closest's stored keys and the Storage tab rule that covers each. The page's files name
// their keys, and each key falls under the same rule on the recorded list (ui/shell's
// storage-rules.test-utils.ts) as on the site's (the shell's rules with this manifest's). The keys:
// - the page's own: the shared link's map view, tile style and projection (tpg_import_view,
//   tpg_map_tile_style, tpg_map_projection, which the map reads at start), the display toggles and
//   settings (closest_show_*, closest_voronoi_opacity, closest_contour_*, closest_group_view), the
//   strategy's two (closest_strategy_max_iterations, _algorithm) and group mode's open teams
//   (closest_group_team_expanded): "Map & display";
// - the classic note's tpg_classic_note_dismissed: no rule ("Other"), as on the recorded list;
// - what the widgets keep under the page's storage keys: the sidebar (tpg_sidebar_closest), the cards'
//   collapse states (tpg_collapse_closest_*) and the leaderboards' heights (tpg_lb_height_closest_*):
//   "Panels & layout";
// - the stores' (tpg_closest_*, the overlays'), which proximity.storage.test.ts pins.
// closest.equivalence.test.tsx checks that the page leaves the recorded storage in every case; here
// every key those recordings hold is checked against both lists.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { installSite, siteStorageRules } from '@tpg-kit/shell';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { RULES as STORAGE_RULES } from '../../../ui/shell/src/storage-rules.test-utils';
import { recording } from '../../../tooling/vitest/goldens.test-utils';
import goldens from './__fixtures__/closest-goldens.json';
import tools from './tool';

const SRC = dirname(fileURLToPath(import.meta.url));
const src = (f: string) => readFileSync(join(SRC, f), 'utf8');

/** The display keys Closest.tsx reads (each once) and then writes (each once), in that order. */
const DISPLAY = [
  'closest_show_target',
  'closest_show_points',
  'closest_show_paths',
  'closest_show_all_paths_v2',
  'closest_show_ignored_points',
  'closest_show_voronoi',
  'closest_voronoi_opacity',
  'closest_show_contour',
  'closest_contour_mode',
  'closest_contour_manual_dist',
  'closest_group_view',
];

/** Every key, with the rule that covers it (null: none, the Storage tab's "Other"). */
const KEYS: [key: string, rule: string | null][] = [
  ['tpg_import_view', 'map-display'],
  ['tpg_map_tile_style', 'map-display'],
  ['tpg_map_projection', 'map-display'],
  ...DISPLAY.map((k): [string, string] => [k, 'map-display']),
  ['closest_strategy_max_iterations', 'map-display'],
  ['closest_strategy_algorithm', 'map-display'],
  ['closest_group_team_expanded', 'map-display'],
  ['tpg_classic_note_dismissed', null],
  ['tpg_sidebar_closest', 'layout'],
  ['tpg_collapse_closest_group_teams', 'layout'],
  ['tpg_collapse_closest_single_dataset', 'layout'],
  ['tpg_lb_height_closest_single_lb', 'layout'],
];

beforeAll(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn(() => Promise.resolve(new Response('', { status: 503 }))),
  );
  installSite({
    name: "Cellery's TPG Tools",
    description: 'For the classic Closest storage tests.',
    home: '/analysis/proximity',
    nav: [{ id: 'analysis', label: 'Analysis', color: 'accent-blue', icon: 'M0 0', defaultPath: '/analysis/proximity' }],
    tools,
    backend: { kind: 'worker', url: 'https://api.example.invalid', discordClientId: 'test-client-id' },
  });
});

const first = (rules: readonly { id: string; test: (k: string) => boolean }[], key: string) => rules.find((r) => r.test(key))?.id ?? null;

describe('the keys', () => {
  const literals = (f: string) => [...src(f).matchAll(/'((?:tpg|closest)_[a-z_0-9]+)'/g)].map((m) => m[1]);
  const storageKeys = (f: string) => [...src(f).matchAll(/\b(storageKey|heightStorageKey)="([^"]+)"/g)].map((m) => `${m[1]}=${m[2]}`);

  it('the page and its modes name their own', () => {
    expect(literals('Closest.tsx')).toEqual([
      'tpg_import_view',
      'tpg_map_tile_style',
      'tpg_map_projection',
      ...DISPLAY,
      ...DISPLAY,
      'closest_strategy_max_iterations',
      'closest_strategy_max_iterations',
      'closest_strategy_algorithm',
      'closest_strategy_algorithm',
    ]);
    expect(literals('closest/GroupMode.tsx')).toEqual(['closest_group_team_expanded']);
    expect(literals('analysis/ClassicNote.tsx')).toEqual(['tpg_classic_note_dismissed']);
    for (const f of [
      'closest/ClosestMap.tsx',
      'closest/SingleMode.tsx',
      'closest/MultiMode.tsx',
      'closest/StrategyDetailsModal.tsx',
      'closest/StrategyExplanationModal.tsx',
      'closest/index.ts',
      'closest/strategy-client.ts',
      'closest/strategy.worker.ts',
    ])
      expect(literals(f), f).toEqual([]);
  });

  it('and hand the widgets these storage keys', () => {
    expect(storageKeys('Closest.tsx')).toEqual(['storageKey=closest', 'storageKey=closest_target']);
    expect(storageKeys('closest/SingleMode.tsx')).toEqual([
      'storageKey=closest_single_dataset',
      'storageKey=closest_single_player_source',
      'storageKey=closest_single_polygon_filter',
      'storageKey=closest_single_results',
      'heightStorageKey=closest_single_lb',
    ]);
    expect(storageKeys('closest/MultiMode.tsx')).toEqual([
      'storageKey=closest',
      'storageKey=closest_multi_leaderboard',
      'heightStorageKey=closest_multi_lb',
      'storageKey=closest_multi_simulator',
    ]);
    expect(storageKeys('closest/GroupMode.tsx')).toEqual([
      'storageKey=closest_group_teams',
      'storageKey=closest_group_leaderboard',
      'heightStorageKey=closest_group_lb',
      'storageKey=closest_group_strategy',
    ]);
  });
});

describe('the Storage tab rules', () => {
  it('each key falls under the same rule on the recorded list and the site’s', () => {
    for (const [key, rule] of KEYS) {
      expect(first(STORAGE_RULES, key), key).toBe(rule);
      expect(first(siteStorageRules(), key), key).toBe(rule);
    }
  });

  it.skipIf(recording())('so does every key the page left in the recordings', () => {
    const left = new Set(Object.values(goldens.cases).flatMap((c) => Object.keys(c.storage)));
    // the page's own and the widgets' among them
    for (const k of [
      'tpg_import_view',
      'tpg_map_tile_style',
      'tpg_map_projection',
      'closest_group_team_expanded',
      'tpg_classic_note_dismissed',
      'tpg_sidebar_closest',
      'tpg_collapse_closest_group_teams',
    ])
      expect(left.has(k), k).toBe(true);
    for (const key of left) expect(first(siteStorageRules(), key), key).toBe(first(STORAGE_RULES, key));
  });
});
