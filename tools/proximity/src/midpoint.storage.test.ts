// The classic Midpoint pages' stored keys, and the Storage tab rule that covers each. The pages keep
// their keys as literals, and each key falls under the same rule on the recorded list (ui/shell's
// storage-rules.test-utils.ts) as on the site's (the shell's rules with this manifest's).
//
// The keys:
// - Cities: tpg_cities_target;
// - Multi: tpg_midpoint_multi_min_dist and the display switches analysis_show_target, _points, _paths,
//   _voronoi and analysis_voronoi_opacity;
// - Single: tpg_list_a_name, tpg_list_b_name, tpg_midpoint_single_layers;
// - Egg: egg_show_target, _source, _heatmap, _contours; Contours: contours_show_target, _sources, _lines;
// - what Single and Multi write from a shared link, which other pages read: tpg_import_view,
//   tpg_map_tile_style, tpg_map_projection.
// The pages also name keys through what they render (the stores' keys, proximity.storage.test.ts; the
// sidebar's and the cards' storage keys, ui/ui's), and midpoint.equivalence.test.tsx checks every key
// the cases leave stored against the recording's.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { installSite, siteStorageRules } from '@tpg-kit/shell';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { RULES as STORAGE_RULES } from '../../../ui/shell/src/storage-rules.test-utils';
import { recording } from '../../../tooling/vitest/goldens.test-utils';
import goldenFile from './__fixtures__/midpoint-goldens.json';
import tools from './tool';

const SRC = dirname(fileURLToPath(import.meta.url));
const src = (f: string) => readFileSync(join(SRC, f), 'utf8');

/** Every key, with the rule that covers it (null: none, the Storage tab's "Other"). */
const KEYS: [key: string, rule: string | null][] = [
  ['tpg_cities_target', 'targets'],
  ['tpg_midpoint_multi_min_dist', 'midpoint'],
  ['analysis_show_target', 'midpoint'],
  ['analysis_show_points', 'midpoint'],
  ['analysis_show_paths', 'midpoint'],
  ['analysis_show_voronoi', 'midpoint'],
  ['analysis_voronoi_opacity', 'midpoint'],
  ['tpg_list_a_name', 'midpoint'],
  ['tpg_list_b_name', 'midpoint'],
  ['tpg_midpoint_single_layers', 'midpoint'],
  ['egg_show_target', 'midpoint'],
  ['egg_show_source', 'midpoint'],
  ['egg_show_heatmap', 'midpoint'],
  ['egg_show_contours', 'midpoint'],
  ['contours_show_target', 'midpoint'],
  ['contours_show_sources', 'midpoint'],
  ['contours_show_lines', 'midpoint'],
  ['tpg_import_view', 'map-display'],
  ['tpg_map_tile_style', 'map-display'],
  ['tpg_map_projection', 'map-display'],
];

beforeAll(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn(() => Promise.resolve(new Response('', { status: 503 }))),
  );
  installSite({
    name: "Cellery's TPG Tools",
    description: 'For the Midpoint storage tests.',
    home: '/midpoint/single',
    nav: [{ id: 'analysis', label: 'Analysis', color: 'accent-blue', icon: 'M0 0', defaultPath: '/analysis/proximity' }],
    tools,
    backend: { kind: 'worker', url: 'https://api.example.invalid', discordClientId: 'test-client-id' },
  });
});

describe('the keys', () => {
  const literals = (f: string) => [...src(f).matchAll(/'((?:tpg|egg|contours|analysis)_[A-Za-z_]+)'/g)].map((m) => m[1]);

  it('each page names its own', () => {
    const SHARED = ['tpg_import_view', 'tpg_map_tile_style', 'tpg_map_projection'];
    expect(literals('MidpointCities.tsx')).toEqual(['tpg_cities_target']);
    expect(literals('MidpointSingle.tsx')).toEqual([
      ...SHARED,
      'tpg_list_a_name',
      'tpg_list_b_name',
      'tpg_list_a_name',
      'tpg_list_b_name',
      'tpg_midpoint_single_layers',
      'tpg_midpoint_single_layers',
    ]);
    const show = ['analysis_show_target', 'analysis_show_points', 'analysis_show_paths', 'analysis_show_voronoi', 'analysis_voronoi_opacity'];
    expect(literals('MidpointMulti.tsx')).toEqual([...SHARED, ...show, ...show, 'tpg_midpoint_multi_min_dist', 'tpg_midpoint_multi_min_dist']);
    const egg = ['egg_show_target', 'egg_show_source', 'egg_show_heatmap', 'egg_show_contours'];
    expect(literals('MidpointEgg.tsx')).toEqual([...egg, ...egg]);
    const contours = ['contours_show_target', 'contours_show_sources', 'contours_show_lines'];
    expect(literals('MidpointContours.tsx')).toEqual([...contours, ...contours]);
    for (const f of [
      'single/SingleMode.tsx',
      'single/SingleMap.tsx',
      'multi/CompareMode.tsx',
      'multi/MultiMap.tsx',
      'cities/CitiesMode.tsx',
      'cities/CitiesMap.tsx',
      'tools/ContourMode.tsx',
      'tools/HeatmapMode.tsx',
    ])
      expect(literals(`midpoint/${f}`), f).toEqual([]);
  });

  it.skipIf(recording())("are what the pages left stored in the cases, with the stores', the sidebar's and the cards' keys", () => {
    const stored = new Set(
      Object.values((goldenFile as { cases: Record<string, { storage: Record<string, string> }> }).cases).flatMap((c) => Object.keys(c.storage)),
    );
    const own = KEYS.map(([k]) => k).filter((k) => stored.has(k));
    expect(own).toEqual(KEYS.map(([k]) => k));
    expect([...stored].filter((k) => !own.includes(k)).sort()).toEqual([
      'tpg_collapse_calc_coverage_quality',
      'tpg_compare_teams',
      'tpg_midpoint_target_mode',
      'tpg_midpoint_targets',
      'tpg_polygon_filter_mode',
      'tpg_sidebar_calculator',
      'tpg_sidebar_cities',
      'tpg_sidebar_contours',
      'tpg_sidebar_egg',
      'tpg_sidebar_multi',
      'tpg_target_coords',
    ]);
  });
});

describe('the Storage tab rules', () => {
  it('each key falls under the same rule on the recorded list and the site’s', () => {
    const first = (rules: readonly { id: string; test: (k: string) => boolean }[], key: string) => rules.find((r) => r.test(key))?.id ?? null;
    for (const [key, rule] of KEYS) {
      expect(first(STORAGE_RULES, key), key).toBe(rule);
      expect(first(siteStorageRules(), key), key).toBe(rule);
    }
  });
});
