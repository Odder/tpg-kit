import { describe, expect, it } from 'vitest';
import { defaultContext, startNextRoundIn, toStored, type StoredConfig } from '@tpg-kit/browser/host';
import type { HostConfig, HostRound, HostTeam } from '@tpg-kit/scoring';
import type { ParsedThreadMessage } from '@tpg-kit/import';
import { newSeasonConfig, nextSeason } from './next-season';

const NOW = new Date('2027-03-10T12:00').getTime();

const posts = (players: Record<string, number>): ParsedThreadMessage[] =>
  Object.entries(players).map(
    ([id, lat]) =>
      ({
        id: `m-${id}`,
        fingerprint: `f-${id}`,
        username: id,
        timestamp: '2027-03-01T18:00:00Z',
        body: `${lat}, 0`,
        imageUrls: [],
        hasImageIndicator: true,
        entries: [{ player: id, playerId: id, coord: { lat, lng: 0 }, rawCoord: `${lat}, 0` }],
        excluded: false,
        reviewed: true,
        source: 'thread',
      }) as unknown as ParsedThreadMessage,
  );

const round = (index: number, status: HostRound['status'], threadMessages: ParsedThreadMessage[] = []) =>
  ({ id: `r${index}`, index, status, snapshot: { threadMessages } }) as unknown as HostRound;

const solo = (...ids: string[]): HostTeam[] => ids.map((id) => ({ id: `t-${id}`, memberIds: [id] }));

/** A stored context with `change`, its current round's target at 0, 0. */
const stored = (change: Partial<HostConfig>): StoredConfig => toStored({ ...defaultContext('Cup'), targets: [{ input: '0, 0', lineEndInput: '' }], ...change });

/** Put posts on the round being played, lock it and move on. */
function play(c: StoredConfig, players: Record<string, number>): void {
  const cur = c.rounds!.find((r) => r.id === c.currentRoundId)!;
  cur.snapshot.threadMessages = posts(players);
  cur.snapshot.targets = [{ id: 't', input: '0, 0', lineEndInput: '' }];
  startNextRoundIn(c, { fromRoundId: cur.id, newRoundId: `${cur.id}+` }, [], NOW);
}

const to = { newId: 'new', roundId: 'new-r', season: 2, name: 'Cup Season 2', firstRoundNumber: 1 };

describe('what the next season is', () => {
  const rounds = [round(1, 'locked'), round(2, 'locked')];
  const named = (name: string, season?: number) => {
    const next = nextSeason({ name, season, rounds })!;
    return [next.season, next.name];
  };

  it("counts the season up, in the name too, or adds it to a name that doesn't say", () => {
    expect(named('Main TPG')).toEqual([2, 'Main TPG Season 2']);
    expect(named('Main TPG', 3)).toEqual([4, 'Main TPG Season 4']);
    expect(named('TPG Season 9', 9)).toEqual([10, 'TPG Season 10']);
    expect(named('TPG s1: Europe', 1)).toEqual([2, 'TPG s2: Europe']);
  });

  it('takes the season from the name when Setup has none', () => {
    expect(named('TPG Season 3')).toEqual([4, 'TPG Season 4']);
  });

  it('only reads a season as one: not the number of something else', () => {
    expect(named("Players 8's 2027 cup")).toEqual([2, "Players 8's 2027 cup Season 2"]);
  });

  it('carries on after the last round played, not one set up ahead', () => {
    const at = (list: HostRound[]) => nextSeason({ name: 'Cup', rounds: list })?.continuesAt;
    expect(at([round(24, 'locked'), round(25, 'locked')])).toBe(26);
    expect(at([round(25, 'locked'), round(26, 'active')])).toBe(26);
    expect(at([round(25, 'locked'), round(26, 'active', posts({ a: 1 }))])).toBe(27);
  });

  it('is nothing before a round is played', () => {
    expect(nextSeason({ name: 'Cup', rounds: [round(1, 'active')] })).toBeNull();
    expect(nextSeason({ name: 'Cup' })).toBeNull();
  });
});

describe("the new season's context", () => {
  it('has one empty round, numbered from where the host chose', () => {
    const c = stored({ teams: solo('a', 'b'), firstRoundNumber: 10 });
    play(c, { a: 1, b: 2 });
    const over = newSeasonConfig(c, to, NOW);
    expect(over.firstRoundNumber).toBeUndefined();
    const on = newSeasonConfig(c, { ...to, firstRoundNumber: 11 }, NOW);
    expect(on.firstRoundNumber).toBe(11);
    for (const [config, index] of [[over, 1] as const, [on, 11] as const]) {
      expect(config.rounds?.map((r) => [r.id, r.index, r.status, r.snapshot.threadMessages.length])).toEqual([['new-r', index, 'active', 0]]);
      expect(config.rounds![0].snapshot.targets.map((t) => t.input)).toEqual(['']);
      expect(config.currentRoundId).toBe('new-r');
    }
  });

  it('leaves the season it was as it was', () => {
    const c = stored({ teams: solo('a', 'b') });
    play(c, { a: 1, b: 2 });
    const before = structuredClone(c);
    newSeasonConfig(c, to, NOW).teams!.push({ id: 'x', memberIds: ['x'] });
    expect(c).toEqual(before);
  });

  it('keeps how rounds are drawn: the target mode, the radius, and Fair Draw without its commitment', () => {
    const c = stored({ targetMode: 'circle', circleRadius: 750 } as Partial<HostConfig>);
    const fair = { enabled: true, drawTimeUtc: '2027-03-01T12:00', seed: 'ours', committed: { code: 'abc' } };
    Object.assign(c.rounds![0].snapshot, { fairDraw: fair });
    const { snapshot } = newSeasonConfig(c, to, NOW).rounds![0];
    expect([snapshot.targetMode, snapshot.circleRadius]).toEqual(['circle', 750]);
    expect(snapshot.fairDraw).toEqual({ enabled: true, drawTimeUtc: expect.any(String), seed: '' });
  });

  it('has everyone a gauntlet knocked out back on the roster, and opens the roster', () => {
    const format = { mode: 'gauntlet', eliminateMode: 'count', eliminateCount: 1 } as const;
    const c = stored({ teams: solo('a', 'b', 'c', 'd'), format, lockRoster: true });
    play(c, { a: 1, b: 2, c: 3, d: 4 });
    play(c, { a: 1, b: 2, c: 3 });
    expect(c.teams?.flatMap((t) => t.memberIds)).toEqual(['a', 'b']);
    const next = newSeasonConfig(c, to, NOW);
    expect(next.teams).toEqual([...solo('a', 'b'), ...solo('d', 'c')]);
    expect(next.lockRoster).toBeUndefined();
    expect(next.format).toEqual(format);
  });

  it('puts a knocked-out player back on their own team, and a player the host took off stays off', () => {
    const format = { mode: 'gauntlet', eliminateMode: 'count', eliminateCount: 1 } as const;
    const c = stored({ teams: [{ id: 'duo', name: 'Duo', memberIds: ['a', 'b'] }, ...solo('c', 'd')], format });
    play(c, { a: 1, b: 4, c: 2, d: 3 });
    c.teams = c.teams!.filter((t) => t.id !== 't-d');
    expect(newSeasonConfig(c, to, NOW).teams).toEqual([{ id: 'duo', name: 'Duo', memberIds: ['a', 'b'] }, ...solo('c')]);
  });

  it("drops last season's seed order", () => {
    const c = stored({ format: { mode: 'swiss', swissRounds: 5, seeds: ['a', 'b'] } });
    expect(newSeasonConfig(c, to, NOW).format).toEqual({ mode: 'swiss', swissRounds: 5 });
  });
});
