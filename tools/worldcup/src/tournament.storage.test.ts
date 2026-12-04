// The Tournament's stored keys and its Storage tab rule. The page keeps its two settings and the
// season under tpg_tt_poolsize, tpg_tt_redraws and tpg_tt_slug (Tournament.tsx), and who
// you are per season under tpg_tt_me (src/bracket-me.ts). The roster overrides are the World Cup's
// (@tpg-kit/browser's tpg_wc_player_overrides: "shared with the World Cup page", as the setup says).
// The manifest's rule is `tournament` at order 110: on the installed site's rules it is the one each
// tpg_tt_ key falls under, and it claims none of the World Cup's or the shell's.
// tournament.equivalence.test.tsx checks the keys the page wrote in every recorded case.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { siteStorageRules } from '@tpg-kit/shell';
import { beforeAll, describe, expect, it } from 'vitest';
import tools from './tool';
import { installTestSite } from './worldcup.site.test-utils';

const SRC = dirname(fileURLToPath(import.meta.url));
const SETTINGS = ['tpg_tt_poolsize', 'tpg_tt_redraws', 'tpg_tt_slug'];
const ME = 'tpg_tt_me';
const TABS = ['BracketTab', 'HeadToHeadTab', 'MatchesTab', 'OverviewTab', 'PlayersTab', 'ProfileTab', 'SetupPanel', 'YourRun', 'shared'];

beforeAll(() => installTestSite([]));

const src = (f: string) => readFileSync(join(SRC, f), 'utf8');
const keys = (text: string) => [...text.matchAll(/'(tpg_[a-z_]+)'/g)].map((m) => m[1]);

describe('the keys', () => {
  it('the page names exactly the three keys; the tabs and the clients none', () => {
    expect(keys(src('./Tournament.tsx'))).toEqual(SETTINGS);
    for (const f of TABS) expect(keys(src(`./tournament/${f}.tsx`)), f).toEqual([]);
    for (const f of ['bracket-client.ts', 'bracket.worker.ts']) expect(keys(src(`./${f}`)), f).toEqual([]);
  });

  it('who you are is stored under tpg_tt_me, by bracket-me.ts', () => {
    expect(keys(src('./bracket-me.ts'))).toEqual([ME]);
    expect(src('./bracket-me.ts')).toContain(`const ME_KEY = '${ME}';`);
  });

  it('the roster overrides are @tpg-kit/browser’s, under the World Cup’s key', () => {
    const overrides = readFileSync(join(SRC, '../../../packages/browser/src/players/overrides.ts'), 'utf8');
    expect(overrides).toContain("const OVERRIDES_KEY = 'tpg_wc_player_overrides';");
  });
});

describe('the Storage tab rule', () => {
  it('is the manifest’s tournament rule, at order 110', () => {
    const tournament = tools.find((t) => t.id === 'tournament')!;
    expect(tournament.storage?.map((r) => [r.id, r.order, r.label, r.reclaimable])).toEqual([['tournament', 110, 'Tournament', false]]);
  });

  it("covers the page's keys, and on the site's rules each falls under it, not the World Cup's or the shell's", () => {
    const rules = siteStorageRules();
    const first = (key: string) => rules.find((r) => r.test(key));
    for (const key of [...SETTINGS, ME]) expect(first(key)?.id, key).toBe('tournament');
    expect(first('tpg_wc_player_overrides')?.id).toBe('worldcup');
    const rule = tools.find((t) => t.id === 'tournament')!.storage![0];
    for (const key of ['tpg_wc_player_overrides', 'tpg_settings', 'tpg_flags', 'tpg_tt', 'tt_poolsize', 'x_tpg_tt_slug'])
      expect(rule.test(key), key).toBe(false);
  });
});

describe('the bracket-me helper (the storage half of finding you in the draw)', () => {
  it('stores a pick per season and hands the package’s findMe the stored picks', async () => {
    const { findMe, saveMe } = await import('./bracket-me');
    const participants = [
      { id: 1, seed: 1, name: 'player-a' },
      { id: 2, seed: 2, name: 'player-b' },
    ];
    localStorage.clear();
    expect(findMe('s', participants, ['player-b'])?.confidence).toBe('exact');
    saveMe('s', 'player-a');
    expect(JSON.parse(localStorage.getItem(ME)!)).toEqual({ s: 'player-a' });
    expect(findMe('s', participants, ['player-b'])).toMatchObject({ index: 0, confidence: 'manual' });
    saveMe('s', null);
    saveMe('t', 'player-b');
    expect(JSON.parse(localStorage.getItem(ME)!)).toEqual({ s: null, t: 'player-b' });
    expect(findMe('s', participants, ['player-b'])).toBeNull();
    localStorage.setItem(ME, 'not json');
    expect(findMe('s', participants, ['player-b'])?.confidence).toBe('exact');
    localStorage.clear();
  });
});
