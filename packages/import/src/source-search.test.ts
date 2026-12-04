import { describe, expect, it } from 'vitest';
import { relevanceScore, relevanceThreshold } from './player-search';
import { rankByRelevance, searchDatasetSources } from './source-search';
import { runSourceSearchScript } from './source-search.golden.test-utils';
import type { User } from './user';

// The recording (source-search.golden.test-utils.ts says how it's made).
const GOLDEN = {
  picker: [1226, 'npeocffhcdijajmmebelpjokajndlipiaiockamhhoonnfaakhjdonmpddjmggco'],
  roster: [1226, 'mknbfjldkpfcjablhhmofhjmfdfjhdfmjmhienofecijmdonmomkpjfnlphanaca'],
  games: [1226, 'dfnkdhjekhopdegnockbaplbihaejbdloegdflggielkhkinidjmkgoommeonglg'],
};

const user = (id: string, name: string, aliases?: string[]): User => ({
  discord_id: id,
  name,
  username: `${name}-login`,
  pointCount: 1,
  ...(aliases ? { aliases } : {}),
});
const entry = (id: string, display_name: string, username = '') => ({ discord_id: id, display_name, username });
const file = (id: string, name: string) => ({ id, name });

describe('rankByRelevance', () => {
  it('keeps the items within the threshold, best first, at most `limit`', () => {
    const items = ['rover-two', 'zzzzzz', 'rovers', 'river', 'rove', 'rover'];
    const all = rankByRelevance('rover', items, (s) => [s], 10);
    // 'rovers' (one more character) and 'rove' (a prefix of the query) score the same, and keep
    // their order; 'river' is a typo, 'zzzzzz' too far off.
    expect(all.map((h) => h.item)).toEqual(['rover', 'rovers', 'rove', 'rover-two', 'river']);
    expect(all[1].score).toBe(all[2].score);
    expect(all.every((h) => h.score <= relevanceThreshold('rover'))).toBe(true);
    expect(rankByRelevance('rover', items, (s) => [s], 3).map((h) => h.item)).toEqual(['rover', 'rovers', 'rove']);
    expect(all[0]).toEqual({ item: 'rover', score: 0, matched: 'rover' });
  });

  it('keeps a score exactly at the threshold', () => {
    // Two wrong characters in six: 2, and the threshold of a six-character query is 2.
    expect(relevanceScore('abcdef', 'abxyef')).toBe(2);
    expect(relevanceThreshold('abcdef')).toBe(2);
    expect(rankByRelevance('abcdef', ['abxyef'], (s) => [s], 4)).toEqual([{ item: 'abxyef', score: 2, matched: 'abxyef' }]);
  });

  it('scores an item by its best name, the first of equal ones', () => {
    const item = { names: ['zzz', 'Atlas', 'atlas', 'atlases'] };
    expect(rankByRelevance('atlas', [item], (i) => i.names, 4)).toEqual([{ item, score: 0, matched: 'Atlas' }]);
  });

  it('keeps the items in their order on equal scores', () => {
    const items = [{ n: 'alp-1' }, { n: 'alp-2' }, { n: 'alp' }, { n: 'alp-3' }];
    expect(rankByRelevance('alp', items, (i) => [i.n], 4).map((h) => h.item.n)).toEqual(['alp', 'alp-1', 'alp-2', 'alp-3']);
  });

  it('finds nothing for an item with no names, or only empty ones', () => {
    expect(rankByRelevance('alp', [{ n: [] as string[] }, { n: [''] }], (i) => i.n, 4)).toEqual([]);
  });
});

describe('searchDatasetSources', () => {
  const players = [user('u1', 'atlas'), user('u2', 'mapper', ['atlas-alt']), user('u3', 'zed')];
  const community = [entry('c1', 'atlas'), entry('c2', 'rover', 'owner-q'), entry('c3', 'tundra')];
  const files = [file('f1', 'atlas.csv'), file('f2', 'tundra'), file('f3', 'zed')];

  it('ranks the groups by their best score, ties in the order players, community, files', () => {
    const groups = searchDatasetSources('atlas', { players, community, files });
    expect(groups.map((g) => [g.kind, g.best])).toEqual([
      ['players', 0],
      ['community', 0],
      ['files', groups[2].best],
    ]);
    expect(groups[2].best).toBeGreaterThan(0);
    expect(searchDatasetSources('tundra', { players, community, files }).map((g) => g.kind)).toEqual(['community', 'files']);
  });

  it('puts a better group first whatever its source', () => {
    const groups = searchDatasetSources('zed', { players: [user('u9', 'zedder')], community: [], files: [file('f9', 'zed')] });
    expect(groups.map((g) => g.kind)).toEqual(['files', 'players']);
  });

  it('cuts players to 5 and community CSVs and files to 4', () => {
    const many = Array.from({ length: 9 }, (_, i) => `atlas-${i}`);
    const groups = searchDatasetSources('atlas', {
      players: many.map((n, i) => user(`u${i}`, n)),
      community: many.map((n, i) => entry(`c${i}`, n)),
      files: many.map((n, i) => file(`f${i}`, n)),
    });
    expect(groups.map((g) => g.hits.length)).toEqual([5, 4, 4]);
  });

  it('finds community CSVs by their display name, or by every name communityNames gives', () => {
    const plain = searchDatasetSources('owner-q', { players: [], community, files: [] });
    expect(plain).toEqual([]);
    const named = searchDatasetSources('owner-q', {
      players: [],
      community,
      files: [],
      communityNames: (e) => [e.display_name, e.username],
    });
    expect(named).toEqual([{ kind: 'community', best: 0, hits: [{ item: community[1], score: 0, matched: 'owner-q' }] }]);
  });

  it('gives players with the name that matched (fuzzySearchPlayersScored)', () => {
    const [group] = searchDatasetSources('atlas-alt', { players, community: [], files: [] });
    expect(group.kind).toBe('players');
    expect(group.hits[0]).toEqual({ player: players[1], score: 0, matchedName: 'atlas-alt' });
  });

  it('gives no group for a source without a hit', () => {
    expect(searchDatasetSources('qqqqqqqq', { players, community, files })).toEqual([]);
  });
});

describe('the dataset search against the recording', () => {
  it('finds the same items, groups and names as DataSourcePicker, DatasetsPlayers and TargetCard', () => {
    expect(runSourceSearchScript({ searchDatasetSources, rankByRelevance })).toEqual(GOLDEN);
  });
});
