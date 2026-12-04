// The World Cup's stored keys and its Storage tab rule. The page keeps its three settings under
// tpg_wc_iterations, tpg_wc_poolsize and tpg_wc_lottery (WorldCup.tsx), and the roster overrides it
// saves through @tpg-kit/browser under tpg_wc_player_overrides. The manifest's rule is `worldcup` at
// order 100: on the installed site's rules it is the one each of those keys falls under, and it
// claims none of the tournament's or the shell's. worldcup.equivalence.test.tsx checks the keys the
// page wrote in every recorded case.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { siteStorageRules } from '@tpg-kit/shell';
import { beforeAll, describe, expect, it } from 'vitest';
import { installTestSite } from './worldcup.site.test-utils';
import tools from './tool';

const SRC = dirname(fileURLToPath(import.meta.url));
const SETTINGS = ['tpg_wc_iterations', 'tpg_wc_poolsize', 'tpg_wc_lottery'];
const OVERRIDES = 'tpg_wc_player_overrides';

beforeAll(() => installTestSite([]));

describe('the keys', () => {
  it('the page names exactly the three settings keys', () => {
    const src = (f: string) => readFileSync(join(SRC, f), 'utf8');
    const keys = (text: string) => [...text.matchAll(/'(tpg_[a-z_]+)'/g)].map((m) => m[1]);
    expect(keys(src('./WorldCup.tsx'))).toEqual(SETTINGS);
    for (const f of [
      'BracketTab',
      'BribesTab',
      'GroupsTab',
      'HeadToHeadTab',
      'ImportGate',
      'MatchesTab',
      'OddsTab',
      'OverviewTab',
      'PlayersTab',
      'SetupPanel',
      'shared',
    ])
      expect(keys(src(`./worldcup/${f}.tsx`)), f).toEqual([]);
  });

  it('the overrides are @tpg-kit/browser’s, under tpg_wc_player_overrides', () => {
    const overrides = readFileSync(join(SRC, '../../../packages/browser/src/players/overrides.ts'), 'utf8');
    expect(overrides).toContain(`const OVERRIDES_KEY = '${OVERRIDES}';`);
  });
});

describe('the Storage tab rule', () => {
  it('is the manifest’s worldcup rule, at order 100', () => {
    const [worldcup] = tools;
    expect(worldcup.id).toBe('worldcup');
    expect(worldcup.storage?.map((r) => [r.id, r.order, r.label, r.reclaimable])).toEqual([['worldcup', 100, 'World Cup', false]]);
  });

  it("covers the page's keys, and on the site's rules each falls under it, not the tournament's or the shell's", () => {
    const rules = siteStorageRules();
    const first = (key: string) => rules.find((r) => r.test(key));
    for (const key of [...SETTINGS, OVERRIDES]) expect(first(key)?.id, key).toBe('worldcup');
    const [worldcup] = tools;
    const rule = worldcup.storage![0];
    for (const key of ['tpg_tt_me', 'tpg_settings', 'tpg_flags', 'tpg_wc', 'wc_iterations', 'x_tpg_wc_lottery']) expect(rule.test(key), key).toBe(false);
  });
});
