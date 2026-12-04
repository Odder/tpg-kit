// biome-ignore-all lint/suspicious/noTemplateCurlyInString: it quotes the source's template literals as text
// Proximity's base: every key its stores and Analysis' model read or write, and the Storage tab rule
// that covers each. The stores keep their keys as literals, and each key falls under the same rule on
// the recorded list (ui/shell's storage-rules.test-utils.ts) as on the site's (the shell's rules with this
// manifest's: labs-analysis 30, closest 70, midpoint 80, the recorded list's own words and order,
// ui/shell's tool-storage-rules.test-utils.ts).
//
// The keys:
// - the closest store's: tpg_closest_players, _groups, _my_group and _antipode;
// - the analysis store's: tpg_compare_teams;
// - the overlays': tpg_kml_overlay_url, tpg_polygon_filter_mode and _url (the share sections read them too);
// - Analysis' setups: the index tpg_labs_analysis_setups, the last-used tpg_labs_analysis_last, the tab's
//   tpg_labs_analysis_active (sessionStorage), the pre-setups roster slot tpg_labs_analysis_roster, and each
//   setup's slots under tpg_labs_analysis (the default setup) or tpg_labs_analysis@<id> (_targets,
//   _target_mode, _target_prov, _setup, _hidden), its picker selections and CSVs, and its roster in
//   IndexedDB (tpg-kv, labs_analysis_roster:<id>);
// - the target stores': tpg_closest_* and tpg_midpoint_* (_targets, _target_mode, _target_prov), and the
//   legacy keys createTargetStore reads: tpg_target_coords and tpg_closest_line_end (Closest), tpg_targets
//   (Midpoint), tpg_closest_target_mode (Closest's old shared mode key, the same name as its own);
// - the saved target's: tpg_target_coords (the classic Contours and Egg pages).
// stores.equivalence.test.ts checks the cases' storage, line by line, against the recording.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { installSite, siteStorageRules } from '@tpg-kit/shell';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { RULES as STORAGE_RULES } from '../../../ui/shell/src/storage-rules.test-utils';
import { TOOL_STORAGE_RULES } from '../../../ui/shell/src/tool-storage-rules.test-utils';
import tools from './tool';

const SRC = dirname(fileURLToPath(import.meta.url));
const src = (f: string) => readFileSync(join(SRC, f), 'utf8');
const proximity = tools[0];

/** Every key, with the rule that covers it (null: none, the Storage tab's "Other"). */
const KEYS: [key: string, rule: string | null][] = [
  ['tpg_closest_players', 'closest'],
  ['tpg_closest_groups', 'closest'],
  ['tpg_closest_my_group', 'closest'],
  ['tpg_closest_antipode', 'closest'],
  ['tpg_compare_teams', 'midpoint'],
  ['tpg_kml_overlay_url', null],
  ['tpg_polygon_filter_mode', null],
  ['tpg_polygon_filter_url', null],
  ['tpg_labs_analysis_setups', 'labs-analysis'],
  ['tpg_labs_analysis_last', 'labs-analysis'],
  ['tpg_labs_analysis_active', 'labs-analysis'],
  ['tpg_labs_analysis_roster', 'labs-analysis'],
  ['tpg_labs_analysis_targets', 'labs-analysis'],
  ['tpg_labs_analysis_target_mode', 'labs-analysis'],
  ['tpg_labs_analysis_target_prov', 'labs-analysis'],
  ['tpg_labs_analysis_setup', 'labs-analysis'],
  ['tpg_labs_analysis_hidden', 'labs-analysis'],
  ['tpg_selection_labs_analysis_dataset', 'labs-analysis'],
  ['tpg_csv_labs_analysis_dataset_b', 'labs-analysis'],
  ['tpg_labs_analysis@abc123_targets', 'labs-analysis'],
  ['tpg_labs_analysis@abc123_setup', 'labs-analysis'],
  ['tpg_selection_labs_analysis@abc123_dataset', 'labs-analysis'],
  ['tpg_csv_labs_analysis@abc123_dataset_b', 'labs-analysis'],
  ['tpg_closest_targets', 'targets'],
  ['tpg_closest_target_mode', 'targets'],
  ['tpg_closest_target_prov', null],
  ['tpg_midpoint_targets', 'targets'],
  ['tpg_midpoint_target_mode', 'targets'],
  ['tpg_midpoint_target_prov', 'midpoint'],
  ['tpg_target_coords', 'targets'],
  ['tpg_closest_line_end', 'targets'],
  ['tpg_targets', 'targets'],
];

beforeAll(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn(() => Promise.resolve(new Response('', { status: 503 }))),
  );
  installSite({
    name: "Cellery's TPG Tools",
    description: 'For the Proximity storage tests.',
    home: '/analysis/proximity',
    nav: [{ id: 'analysis', label: 'Analysis', color: 'accent-blue', icon: 'M0 0', defaultPath: '/analysis/proximity' }],
    tools,
    backend: { kind: 'worker', url: 'https://api.example.invalid', discordClientId: 'test-client-id' },
  });
});

describe('the keys', () => {
  const literals = (f: string) => [...src(f).matchAll(/'(tpg_[A-Za-z_@:]+)'/g)].map((m) => m[1]);

  it('each store names its own', () => {
    expect(literals('stores/closest.ts')).toEqual(['tpg_closest_my_group', 'tpg_closest_players', 'tpg_closest_groups', 'tpg_closest_antipode']);
    expect(literals('stores/analysis.ts')).toEqual(['tpg_compare_teams']);
    expect(literals('stores/polygon-filter.ts')).toEqual([
      'tpg_polygon_filter_mode',
      'tpg_polygon_filter_mode',
      'tpg_polygon_filter_url',
      'tpg_polygon_filter_url',
      'tpg_polygon_filter_url',
      'tpg_polygon_filter_url',
    ]);
    expect(literals('stores/kml-overlay.ts')).toEqual(['tpg_kml_overlay_url', 'tpg_kml_overlay_url', 'tpg_kml_overlay_url', 'tpg_kml_overlay_url']);
    expect(literals('stores/targets.ts')).toEqual(['tpg_closest', 'tpg_midpoint']);
    expect(literals('analysis/setups.ts')).toEqual([
      'tpg_labs_analysis_setups',
      'tpg_labs_analysis_last',
      'tpg_labs_analysis_active',
      'tpg_labs_analysis',
      'tpg_labs_analysis_roster',
    ]);
    expect(literals('saved-target.ts')).toEqual(['tpg_target_coords']);
    expect(literals('share-sections.ts')).toEqual([
      'tpg_closest',
      'tpg_midpoint',
      'tpg_map_tile_style',
      'tpg_map_projection',
      'tpg_polygon_filter_url',
      'tpg_polygon_filter_mode',
      'tpg_kml_overlay_url',
    ]);
    for (const f of [
      'analysis/roster.ts',
      'analysis/share.ts',
      'analysis/link-import.ts',
      'stores/my-maps.ts',
      'start.ts',
      'cities.ts',
      'types.ts',
      'ShareModal.tsx',
    ])
      expect(literals(f), f).toEqual([]);
  });

  it("the setups' per-setup slots and the roster's IndexedDB record keep their names", async () => {
    const setups = await import('./analysis/setups');
    expect(setups.ownedLocalKeys('default')).toEqual([
      'tpg_labs_analysis_targets',
      'tpg_labs_analysis_target_mode',
      'tpg_labs_analysis_target_prov',
      'tpg_labs_analysis_setup',
      'tpg_labs_analysis_hidden',
      'tpg_selection_labs_analysis_dataset',
      'tpg_csv_labs_analysis_dataset',
      'tpg_selection_labs_analysis_dataset_b',
      'tpg_csv_labs_analysis_dataset_b',
      'tpg_labs_analysis_roster',
    ]);
    expect(setups.ownedLocalKeys('abc123')).toEqual([
      'tpg_labs_analysis@abc123_targets',
      'tpg_labs_analysis@abc123_target_mode',
      'tpg_labs_analysis@abc123_target_prov',
      'tpg_labs_analysis@abc123_setup',
      'tpg_labs_analysis@abc123_hidden',
      'tpg_selection_labs_analysis@abc123_dataset',
      'tpg_csv_labs_analysis@abc123_dataset',
      'tpg_selection_labs_analysis@abc123_dataset_b',
      'tpg_csv_labs_analysis@abc123_dataset_b',
    ]);
    expect(setups.rosterKvKey('abc123')).toBe('labs_analysis_roster:abc123');
  });

  it("the target stores' prefixes give these keys, and createTargetStore reads these legacy keys", () => {
    const store = readFileSync(join(SRC, '../../../ui/widgets/src/ui/targetStore.ts'), 'utf8');
    expect(store).toContain('const TARGETS_KEY = `${storagePrefix}_targets`;');
    expect(store).toContain('const TARGET_MODE_KEY = `${storagePrefix}_target_mode`;');
    expect(store).toContain('const PROVENANCE_KEY = `${storagePrefix}_target_prov`;');
    expect([...store.matchAll(/'(tpg_[a-z_]+)'/g)].map((m) => m[1])).toEqual([
      'tpg_closest',
      'tpg_target_coords',
      'tpg_closest_line_end',
      'tpg_midpoint',
      'tpg_targets',
      'tpg_closest',
      'tpg_closest_target_mode',
    ]);
  });
});

describe('the Storage tab rules', () => {
  it("the manifest's are the recorded list's three, word for word, in its order", () => {
    const old = TOOL_STORAGE_RULES.find((t) => t.id === 'proximity')!;
    expect(proximity.storage?.map((r) => [r.id, r.order, r.label, r.description, r.reclaimable])).toEqual(
      old.rules.map((r) => [r.id, r.order, r.label, r.description, r.reclaimable]),
    );
    expect(proximity.storage?.map((r) => r.id)).toEqual(['labs-analysis', 'closest', 'midpoint']);
  });

  it('each key falls under the same rule on the recorded list and the site’s', () => {
    const first = (rules: readonly { id: string; test: (k: string) => boolean }[], key: string) => rules.find((r) => r.test(key))?.id ?? null;
    for (const [key, rule] of KEYS) {
      expect(first(STORAGE_RULES, key), key).toBe(rule);
      expect(first(siteStorageRules(), key), key).toBe(rule);
    }
  });
});
