// The stores against their recording: every case of stores.cases.test-utils.ts, played on the tool's
// modules (stores.kit.test-utils.ts), must log exactly what the recording holds
// (__fixtures__/stores-goldens.json): every storage read and write in the order it happened, every
// fetch, the console, what each call returned, and everything stored after each step.
//
// The site's fetch is a Worker site's here (the global fetch, looked up at each call: ui/shell's
// auth/start.ts), so a My Maps read reaches the cases' fetch; start.worker-site.test.ts and
// start.mock-site.test.ts check the real siteFetch() on both kinds of site.
//
// The goldens are also read as statements: the keys the stores write, the legacy shapes they read,
// and the restore at start.
import { describe, expect, it, vi } from 'vitest';
import { goldenRecorder, recording, withoutMeta } from '../../../tooling/vitest/goldens.test-utils';
import goldenFile from './__fixtures__/stores-goldens.json';
import { playStores, storesCases } from './stores.cases.test-utils';
import { loadPort } from './stores.kit.test-utils';

vi.mock('@tpg-kit/shell/api', () => ({
  siteFetch: () => (url: string, init?: RequestInit) => globalThis.fetch(url, init),
  siteApi: () => {
    throw new Error('the store cases use no API client');
  },
}));

const goldens = goldenFile as unknown as Record<string, string[]>;
const cases = storesCases();
const recorder = goldenRecorder(import.meta.url, './__fixtures__/stores-goldens.json', { ids: cases.map((c) => c.name) });

/** The first line where two logs differ, readable in a failure. */
function firstDifference(want: string[], got: string[]): string | null {
  for (let i = 0; i < Math.max(want.length, got.length); i++) {
    if (want[i] !== got[i]) return `line ${i + 1}:\n  old:  ${want[i]}\n  port: ${got[i]}\n  (after: ${want.slice(Math.max(0, i - 3), i).join(' | ')})`;
  }
  return null;
}

describe.skipIf(recording())('the goldens', () => {
  it('hold one recording per case, no more and no fewer', () => {
    expect(Object.keys(withoutMeta(goldens))).toEqual(cases.map((c) => c.name));
  });

  it('show every key the stores write, read and remove, and nothing else (setup ids as <id>)', () => {
    const keys = (re: RegExp) => {
      const out = new Set<string>();
      for (const lines of Object.values(withoutMeta(goldens)))
        for (const l of lines) {
          const m = re.exec(l);
          if (m) out.add(m[1].replace(/@(?!b_|c_|d_|nope_)[a-z0-9]+_/, '@<id>_').replace(/:(?!default|s1|s2|s3)[a-z0-9]+$/, ':<id>'));
        }
      return [...out].sort();
    };
    // written (tpg_labs_analysis_roster only by a case putting an old slot back; the stores read it and remove it)
    expect(keys(/^local set (\S+) = /)).toEqual([
      'tpg_closest_antipode',
      'tpg_closest_groups',
      'tpg_closest_my_group',
      'tpg_closest_players',
      'tpg_closest_target_mode',
      'tpg_closest_target_prov',
      'tpg_closest_targets',
      'tpg_compare_teams',
      'tpg_kml_overlay_url',
      'tpg_labs_analysis@<id>_hidden',
      'tpg_labs_analysis@<id>_setup',
      'tpg_labs_analysis@<id>_targets',
      'tpg_labs_analysis_last',
      'tpg_labs_analysis_roster',
      'tpg_labs_analysis_setups',
      'tpg_midpoint_target_mode',
      'tpg_midpoint_targets',
      'tpg_polygon_filter_mode',
      'tpg_polygon_filter_url',
      'tpg_selection_labs_analysis@<id>_dataset',
      'tpg_target_coords',
    ]);
    // the legacy keys the target stores and the roster read
    expect(keys(/^local get (\S+)$/)).toEqual(expect.arrayContaining(['tpg_target_coords', 'tpg_closest_line_end', 'tpg_targets', 'tpg_labs_analysis_roster']));
    // the tab's setup is the one sessionStorage key
    expect(keys(/^session (?:get|set) (\S+)/)).toEqual(['tpg_labs_analysis_active']);
    // the rosters live in IndexedDB (tpg-kv), one record per setup
    expect(keys(/^ {6}s:"(labs_analysis_roster:[^"]+)" = /)).toEqual([
      'labs_analysis_roster:<id>',
      'labs_analysis_roster:default',
      'labs_analysis_roster:s1',
      'labs_analysis_roster:s2',
      'labs_analysis_roster:s3',
    ]);
  });

  it('show the restore at start: the filter read first, then the overlay, each one fetch of the My Maps export', () => {
    const lines = goldens['start: a reload with a stored filter and overlay restores both, the filter first'];
    const from = lines.indexOf('== load');
    // the page load's lines: up to the first probe
    const load = lines.slice(
      from,
      lines.findIndex((l, i) => i > from && l.startsWith('= ')),
    );
    expect(load.filter((l) => /^(local get tpg_(polygon_filter|kml_overlay)|fetch )/.test(l))).toEqual([
      'local get tpg_polygon_filter_mode',
      'local get tpg_polygon_filter_url',
      'fetch https://www.google.com/maps/d/kml?mid=mock-area-1&forcekml=1',
      'local get tpg_kml_overlay_url',
      'fetch https://www.google.com/maps/d/kml?mid=mock-alpha-1&forcekml=1',
    ]);
  });
});

describe('the stores read, write and restore as recorded', () => {
  for (const c of cases)
    it(c.name, async () => {
      const got = await playStores(c, loadPort);
      if (recorder.record(c.name, got)) return;
      const want = goldens[c.name];
      expect(want, 'a golden for this case').toBeDefined();
      expect(firstDifference(want, got)).toBeNull();
    });
});
