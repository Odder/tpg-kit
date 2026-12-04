// biome-ignore-all lint/suspicious/noTemplateCurlyInString: it quotes the source's template literals as text
// Analysis' stored keys and the Storage tab rule that covers each. Analysis.tsx names its keys, its five
// siblings name none, and each key falls under the same rule on the recorded list (ui/shell's
// storage-rules.test-utils.ts) as on the site's (the shell's rules with this manifest's). The keys:
// - the page's own: the ignored points (tpg_labs_analysis_ignored) and the display choices
//   (tpg_labs_analysis_display), both global, and each setup's hidden players (`${setupPrefix(id)}_hidden`:
//   tpg_labs_analysis_hidden, or tpg_labs_analysis@<id>_hidden): "Analysis Lab";
// - the pickers' selections it reads (tpg_selection_<picker key>: tpg_selection_labs_analysis_dataset and
//   _b, or with @<id>): "Analysis Lab";
// - the live polygon filter's URL it reads (tpg_polygon_filter_url, the store's): no rule ("Other");
// - the classic pages' rosters it offers to import, read only (tpg_closest_players, tpg_closest_groups,
//   tpg_compare_teams): their stores' rules;
// - the PoC era's keys it copies once, as the module loads, to the Analysis Lab's (tpg_poc_closest_targets,
//   _target_mode, _target_prov, _display, and the pickers' tpg_selection_ and tpg_csv_ keys for the two
//   datasets): a key already there is left alone (checked below);
// - the setups', the roster's and the target store's (tpg_labs_analysis_setups … and labs_analysis_roster:<id>
//   in IndexedDB): proximity.storage.test.ts's.
// analysis.equivalence.test.tsx checks that the page leaves the recorded storage in every case; here
// every key those recordings hold is checked against both lists.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { installSite, siteStorageRules } from '@tpg-kit/shell';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { RULES as STORAGE_RULES } from '../../../ui/shell/src/storage-rules.test-utils';
import { recording } from '../../../tooling/vitest/goldens.test-utils';
import goldens from './__fixtures__/analysis-goldens.json';
import tools from './tool';

const SRC = dirname(fileURLToPath(import.meta.url));
const src = (f: string) => readFileSync(join(SRC, f), 'utf8');

/** The PoC era's keys and the Analysis Lab's they're copied to (Analysis.tsx's renames, in order). */
const RENAMES: [from: string, to: string][] = [
  ['tpg_poc_closest_targets', 'tpg_labs_analysis_targets'],
  ['tpg_poc_closest_target_mode', 'tpg_labs_analysis_target_mode'],
  ['tpg_poc_closest_target_prov', 'tpg_labs_analysis_target_prov'],
  ['tpg_poc_closest_display', 'tpg_labs_analysis_display'],
  ['tpg_selection_poc_closest_dataset', 'tpg_selection_labs_analysis_dataset'],
  ['tpg_selection_poc_closest_dataset_b', 'tpg_selection_labs_analysis_dataset_b'],
  ['tpg_csv_poc_closest_dataset', 'tpg_csv_labs_analysis_dataset'],
  ['tpg_csv_poc_closest_dataset_b', 'tpg_csv_labs_analysis_dataset_b'],
];

/** Every key, with the rule that covers it (null: none, the Storage tab's "Other"). */
const KEYS: [key: string, rule: string | null][] = [
  ['tpg_labs_analysis_ignored', 'labs-analysis'],
  ['tpg_labs_analysis_display', 'labs-analysis'],
  ['tpg_labs_analysis_hidden', 'labs-analysis'],
  ['tpg_labs_analysis@abc123_hidden', 'labs-analysis'],
  ['tpg_selection_labs_analysis_dataset', 'labs-analysis'],
  ['tpg_selection_labs_analysis_dataset_b', 'labs-analysis'],
  ['tpg_selection_labs_analysis@abc123_dataset', 'labs-analysis'],
  ['tpg_polygon_filter_url', null],
  ['tpg_closest_players', 'closest'],
  ['tpg_closest_groups', 'closest'],
  ['tpg_compare_teams', 'midpoint'],
  ['tpg_poc_closest_targets', null],
  ['tpg_poc_closest_target_mode', 'targets'],
  ['tpg_poc_closest_target_prov', null],
  ['tpg_poc_closest_display', null],
  ['tpg_selection_poc_closest_dataset', 'layout'],
  ['tpg_selection_poc_closest_dataset_b', 'layout'],
  ['tpg_csv_poc_closest_dataset', 'csv'],
  ['tpg_csv_poc_closest_dataset_b', 'csv'],
  ['tpg_labs_analysis_targets', 'labs-analysis'],
  ['tpg_labs_analysis_target_mode', 'labs-analysis'],
  ['tpg_labs_analysis_target_prov', 'labs-analysis'],
  ['tpg_csv_labs_analysis_dataset', 'labs-analysis'],
  ['tpg_csv_labs_analysis_dataset_b', 'labs-analysis'],
];

beforeAll(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn(() => Promise.resolve(new Response('', { status: 503 }))),
  );
  installSite({
    name: "Cellery's TPG Tools",
    description: 'For the Analysis storage tests.',
    home: '/analysis/proximity',
    nav: [{ id: 'analysis', label: 'Analysis', color: 'accent-blue', icon: 'M0 0', defaultPath: '/analysis/proximity' }],
    tools,
    backend: { kind: 'worker', url: 'https://api.example.invalid', discordClientId: 'test-client-id' },
  });
});

const first = (rules: readonly { id: string; test: (k: string) => boolean }[], key: string) => rules.find((r) => r.test(key))?.id ?? null;

describe('the keys', () => {
  const literals = (f: string) => [...src(f).matchAll(/'((?:tpg|labs)_[a-z_0-9]+)'/g)].map((m) => m[1]);
  const templates = (f: string) => [...src(f).matchAll(/`([^`]*\$\{[^`]*)`/g)].map((m) => m[1]).filter((s) => /tpg_|_hidden/.test(s));

  it('Analysis.tsx names its own, in this order', () => {
    expect(literals('Analysis.tsx')).toEqual([
      ...RENAMES.flat(),
      'tpg_labs_analysis_ignored',
      'tpg_labs_analysis_display',
      'tpg_polygon_filter_url',
      'tpg_closest_players',
      'tpg_closest_groups',
      'tpg_compare_teams',
    ]);
    expect(templates('Analysis.tsx')).toEqual([
      'tpg_selection_${pickerKey}',
      '${setupPrefix(SETUP_ID)}_hidden',
      'tpg_selection_${PICK_A}',
      'tpg_selection_${pickerKey}',
      'tpg_selection_${key}',
    ]);
  });

  it('and its siblings name none', () => {
    for (const f of [
      'analysis/Deadzones.tsx',
      'analysis/SetupSwitcher.tsx',
      'analysis/AddPointDialog.tsx',
      'analysis/useRadiusContours.ts',
      'analysis/radius-client.ts',
      'analysis/radius.worker.ts',
    ]) {
      expect(literals(f), f).toEqual([]);
      expect(src(f), f).not.toMatch(/localStorage|sessionStorage|indexedDB/);
    }
  });

  it('the PoC era’s keys are copied once, as the page’s module loads, and a key already there is left alone', async () => {
    localStorage.clear();
    RENAMES.forEach(([from], i) => localStorage.setItem(from, `poc-${i}`));
    localStorage.setItem('tpg_labs_analysis_display', 'already-here');
    vi.resetModules();
    await import('./Analysis');
    for (const [i, [from, to]] of RENAMES.entries()) {
      expect(localStorage.getItem(from), from).toBe(`poc-${i}`);
      expect(localStorage.getItem(to), to).toBe(to === 'tpg_labs_analysis_display' ? 'already-here' : `poc-${i}`);
    }
    localStorage.clear();
  });
});

describe('the Storage tab rules', () => {
  it('each key falls under the same rule on the recorded list and the site’s', () => {
    expect(KEYS.map(([key]) => [key, first(STORAGE_RULES, key)])).toEqual(KEYS);
    expect(KEYS.map(([key]) => [key, first(siteStorageRules(), key)])).toEqual(KEYS);
  });

  it.skipIf(recording())('so does every key the page left in the recordings', () => {
    const left = new Set(Object.values(goldens.cases).flatMap((c) => Object.keys(c.storage)));
    // the page's own among them
    for (const k of [
      'tpg_labs_analysis_ignored',
      'tpg_labs_analysis_display',
      'tpg_labs_analysis_hidden',
      'tpg_selection_labs_analysis_dataset',
      'tpg_selection_labs_analysis_dataset_b',
      'tpg_polygon_filter_url',
    ])
      expect(left.has(k), k).toBe(true);
    for (const key of left) expect(first(siteStorageRules(), key), key).toBe(first(STORAGE_RULES, key));
  });
});
