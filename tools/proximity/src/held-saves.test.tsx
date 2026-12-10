// A save made while Solid holds the tick (docs/solid.md, "held"): a page with an on-screen async memo
// that reads the players, the groups, the teams or a setup's roster asks again for an edit, and until
// its answer lands the store shows the list from before the edit. No page of the tool has such a memo
// over them today; a change that puts a <Loading> over one would. What is saved must be the edit all
// the same, a microtask behind the write as ever:
// - the closest store's players and groups, and the analysis store's teams, by their own functions and
//   by a page's own write and save (Closest's players from a link, MidpointMulti's teams from a link);
// - the Analysis page's roster (createLabRoster), which keeps each setup's roster in IndexedDB.
import { type JSX, render } from '@solidjs/web';
import { createMemo, createRoot, flush, Loading } from 'solid-js';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { allowSolidDiagnostics } from '../../../tooling/vitest/jsdom.test-utils';
import { createLabRoster } from './analysis/roster';
import * as analysis from './stores/analysis';
import * as closest from './stores/closest';

// The roster's IndexedDB, as a map: kvSet keeps a structured clone, as IndexedDB does (a store proxy
// would throw there too).
const kv = vi.hoisted(() => new Map<string, unknown>());
vi.mock('@tpg-kit/browser/storage', () => ({
  kvGet: async (key: string) => kv.get(key),
  kvSet: async (key: string, value: unknown) => {
    kv.set(key, structuredClone(value));
    return true;
  },
  kvRemove: async (key: string) => {
    kv.delete(key);
  },
}));

beforeAll(() => {
  // the stores' perf lines, and their warning about many saves in one second
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterAll(() => vi.restoreAllMocks());
// What a test mounted or made goes first, a failed test's too: a page left on screen would hold the
// next test's ticks.
const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const done of cleanups.splice(0)) done();
  closest.resetClosest();
  analysis.resetAnalysis();
  flush();
  document.body.innerHTML = '';
  localStorage.clear();
  kv.clear();
});

const settle = (ms = 30) => new Promise<void>((r) => setTimeout(r, ms));
const mount = (view: () => JSX.Element) => {
  const root = document.createElement('div');
  document.body.append(root);
  return render(view, root);
};

/**
 * What holds a tick: `Held` is an async memo on screen, under a <Loading>, that reads what `read`
 * reads. Its first answer is the page's first paint; for every change after it asks again, and
 * answers only when `release()` lets it. Until then Solid holds the tick that made the change.
 */
function holding() {
  let asks = 0;
  const waiting: (() => void)[] = [];
  function Held(props: { read: () => unknown }) {
    const answer = createMemo(async () => {
      const value = props.read();
      if (++asks > 1) await new Promise<void>((r) => waiting.push(r));
      return String(value);
    });
    return (
      <Loading fallback={<i>loading</i>}>
        <b>{answer()}</b>
      </Loading>
    );
  }
  return {
    Held,
    /** How many answers are being waited for. */
    held: () => waiting.length,
    /** Lets every answer land, the ones asked for meanwhile too. */
    release: async () => {
      while (waiting.length > 0) {
        for (const go of waiting.splice(0)) go();
        await settle();
      }
    },
  };
}

/** A page whose analysis reads all of `read()`, and asks again for every change in it. */
async function heldOver(read: () => unknown) {
  // The page asks again for every edit and answers none until it's let go, and Solid says so: each ask
  // abandons the one before, and the writes wait with nothing new on screen. That hold is what these
  // tests are about.
  allowSolidDiagnostics('ABANDONED_FLIGHTS', 'SILENT_HOLD');
  const hold = holding();
  cleanups.push(mount(() => <hold.Held read={() => JSON.stringify(read())} />));
  await settle();
  return hold;
}

/** A setup's roster, as the Analysis page makes it, loaded (nothing stored yet). */
async function labRoster(key: string) {
  const roster = createRoot((dispose) => {
    cleanups.push(dispose);
    return createLabRoster(key);
  });
  await roster.load();
  return roster;
}

const stored = (key: string) => JSON.parse(localStorage.getItem(key) ?? 'null');
const EIFFEL = { lat: 48.8584, lng: 2.2945 };
const COLOSSEUM = { lat: 41.8902, lng: 12.4922 };
const csv = (name: string, ...points: { lat: number; lng: number }[]) => ({ source: 'csv' as const, name, points });

describe('the closest store, while the tick is held', () => {
  it('saves each player edit: added, named, removed, and a page’s own list with its own save', async () => {
    const page = await heldOver(() => closest.players);
    const a = closest.addPlayer();
    await settle();
    // held: the store still shows no player
    expect(page.held()).toBe(1);
    expect(closest.players.length).toBe(0);
    expect(stored('tpg_closest_players')).toEqual([{ id: a.id, name: 'Player 1' }]);

    // a tick later, still held: a second player, the first one's dataset (which names it)
    const b = closest.addPlayer();
    closest.updatePlayer(a.id, csv('player-a.csv', EIFFEL));
    await settle();
    expect(closest.players.length).toBe(0);
    expect(stored('tpg_closest_players')).toEqual([
      { id: a.id, name: 'player-a', importedPoints: [{ ...EIFFEL }], source: 'csv', sourceName: 'player-a.csv' },
      { id: b.id, name: 'Player 2' },
    ]);

    closest.removePlayer(a.id);
    await settle();
    expect(stored('tpg_closest_players')).toEqual([{ id: b.id, name: 'Player 2' }]);

    // Closest's players from a shared link: the page writes the list and queues the save itself
    closest.setPlayers(() => [{ id: 'p-q', name: 'player-q', color: '#000000', data: csv('player-q', COLOSSEUM) }]);
    queueMicrotask(() => closest.savePlayersToStorage());
    await settle();
    const fromLink = [{ id: 'p-q', name: 'player-q', importedPoints: [{ ...COLOSSEUM }], source: 'csv', sourceName: 'player-q' }];
    expect(closest.players.length).toBe(0);
    expect(stored('tpg_closest_players')).toEqual(fromLink);

    await page.release();
    expect(closest.players.map((p) => p.name)).toEqual(['player-q']);
    expect(stored('tpg_closest_players')).toEqual(fromLink);
  });

  it('saves each group edit: a group, its members, their names, data and bench, and the removes', async () => {
    const page = await heldOver(() => closest.groups);
    const g = closest.addGroup();
    const m = closest.addMemberToGroup(g.id);
    await settle();
    expect(page.held()).toBe(1);
    expect(closest.groups.length).toBe(0);
    const member = { id: m.id, name: '', enabled: true, source: null, sourceName: '', points: [] };
    expect(stored('tpg_closest_groups')).toEqual([{ id: g.id, name: 'Team 1', members: [member] }]);

    // still held, a tick at a time
    closest.renameGroup(g.id, 'Blue');
    await settle();
    expect(stored('tpg_closest_groups')[0].name).toBe('Blue');
    closest.renameMember(g.id, m.id, 'player-a');
    closest.updateMemberData(g.id, m.id, csv('player-a', EIFFEL));
    await settle();
    expect(stored('tpg_closest_groups')[0].members).toEqual([{ ...member, name: 'player-a', source: 'csv', sourceName: 'player-a', points: [{ ...EIFFEL }] }]);
    closest.toggleMemberEnabled(g.id, m.id);
    await settle();
    expect(stored('tpg_closest_groups')[0].members[0].enabled).toBe(false);
    closest.setMemberEnabled(g.id, m.id, true);
    await settle();
    expect(stored('tpg_closest_groups')[0].members[0].enabled).toBe(true);

    const second = closest.addGroup();
    closest.removeMemberFromGroup(g.id, m.id);
    await settle();
    expect(stored('tpg_closest_groups')).toEqual([
      { id: g.id, name: 'Blue', members: [] },
      { id: second.id, name: 'Team 2', members: [] },
    ]);
    closest.removeGroup(g.id);
    await settle();
    expect(closest.groups.length).toBe(0);
    expect(stored('tpg_closest_groups')).toEqual([{ id: second.id, name: 'Team 2', members: [] }]);

    // the groups replaced whole (as an imported sheet replaces them) and saved a microtask later
    closest.setGroups(() => [
      { id: 'g-q', name: 'Red', color: '#000000', members: [{ id: 'm-q', name: 'player-q', enabled: true, data: csv('player-q', COLOSSEUM) }] },
    ]);
    queueMicrotask(() => closest.saveGroupsToStorage());
    await settle();
    const imported = [
      { id: 'g-q', name: 'Red', members: [{ id: 'm-q', name: 'player-q', enabled: true, source: 'csv', sourceName: 'player-q', points: [{ ...COLOSSEUM }] }] },
    ];
    expect(closest.groups.length).toBe(0);
    expect(stored('tpg_closest_groups')).toEqual(imported);

    await page.release();
    expect(closest.groups.map((x) => x.name)).toEqual(['Red']);
    expect(stored('tpg_closest_groups')).toEqual(imported);
  });

  it('with nothing held, a save is in the turn of its write, as before', async () => {
    const a = closest.addPlayer();
    const g = closest.addGroup();
    // a promise's turn later: no timer has run
    await Promise.resolve();
    expect(stored('tpg_closest_players')).toEqual([{ id: a.id, name: 'Player 1' }]);
    expect(stored('tpg_closest_groups')).toEqual([{ id: g.id, name: 'Team 1', members: [] }]);
  });
});

describe('the analysis store, while the tick is held', () => {
  const player = (name: string, point: { lat: number; lng: number }) => ({ source: 'csv' as const, name, points: [{ ...point }] });

  it('saves each team edit: added, its players (which name it), removed, and a page’s own list with its own save', async () => {
    const page = await heldOver(() => analysis.teams);
    const t = analysis.addTeam();
    await settle();
    expect(page.held()).toBe(1);
    expect(analysis.teams.length).toBe(0);
    expect(stored('tpg_compare_teams')).toEqual([{ id: t.id, name: 'Team 1' }]);

    const u = analysis.addTeam();
    analysis.updateTeamPlayer(t.id, 'A', csv('player-a', EIFFEL));
    analysis.updateTeamPlayer(t.id, 'B', csv('player-b', COLOSSEUM));
    await settle();
    expect(analysis.teams.length).toBe(0);
    expect(stored('tpg_compare_teams')).toEqual([
      { id: t.id, name: 'play-play', playerA: player('player-a', EIFFEL), playerB: player('player-b', COLOSSEUM) },
      { id: u.id, name: 'Team 2' },
    ]);

    analysis.removeTeam(u.id);
    await settle();
    expect(stored('tpg_compare_teams')).toEqual([{ id: t.id, name: 'play-play', playerA: player('player-a', EIFFEL), playerB: player('player-b', COLOSSEUM) }]);

    // MidpointMulti's teams from a shared link: the page writes the list and queues the save itself
    analysis.setTeams(() => [
      { id: 't-q', name: 'player-q + player-r', color: '#000000', playerA: csv('player-q', EIFFEL), playerB: csv('player-r', COLOSSEUM) },
    ]);
    queueMicrotask(() => analysis.saveTeamsToStorage());
    await settle();
    const fromLink = [{ id: 't-q', name: 'player-q + player-r', playerA: player('player-q', EIFFEL), playerB: player('player-r', COLOSSEUM) }];
    expect(analysis.teams.length).toBe(0);
    expect(stored('tpg_compare_teams')).toEqual(fromLink);

    await page.release();
    expect(analysis.teams.map((x) => x.name)).toEqual(['player-q + player-r']);
    expect(stored('tpg_compare_teams')).toEqual(fromLink);
  });

  it('with nothing held, a save is in the turn of its write, as before', async () => {
    const t = analysis.addTeam();
    await Promise.resolve();
    expect(stored('tpg_compare_teams')).toEqual([{ id: t.id, name: 'Team 1' }]);
  });
});

describe('the Analysis roster, while the tick is held', () => {
  const KEY = 'labs_analysis_roster:held';
  const names = () =>
    (kv.get(KEY) as { name: string; members: { name: string; enabled: boolean; points: unknown[] }[] }[] | undefined)?.map((c) => [
      c.name,
      c.members.map((m) => `${m.name}${m.enabled ? '' : ' (benched)'} ${m.points.length}`),
    ]);

  it('saves each edit: competitors and members added, changed and removed, a list added, replaced and cleared', async () => {
    const roster = await labRoster(KEY);
    const page = await heldOver(() => roster.competitors);

    const a = roster.addSingle({ name: 'player-a', points: [{ ...EIFFEL }] });
    await settle();
    expect(page.held()).toBe(1);
    expect(roster.competitors.length).toBe(0);
    expect(names()).toEqual([['player-a', ['player-a 1']]]);

    // still held, a tick at a time
    const team = roster.add({ name: 'Blue', members: [{ name: 'player-b' }, { name: 'player-c' }] });
    const d = roster.addMember(team.id, { name: 'player-d' });
    await settle();
    expect(names()).toEqual([
      ['player-a', ['player-a 1']],
      ['Blue', ['player-b 0', 'player-c 0', 'player-d 0']],
    ]);
    roster.updateMember(team.id, d.id, { enabled: false, name: 'player-d2' });
    roster.addMemberPoint(team.id, d.id, { ...COLOSSEUM });
    roster.removeMember(team.id, team.members[0].id);
    roster.update(team.id, { name: 'Green' });
    await settle();
    expect(names()).toEqual([
      ['player-a', ['player-a 1']],
      ['Green', ['player-c 0', 'player-d2 (benched) 1']],
    ]);
    roster.remove(a.id);
    roster.addMany([{ id: 'c-e', name: 'player-e', color: '#a855f7', members: [{ id: 'm-e', name: 'player-e', source: null, enabled: true, points: [] }] }]);
    await settle();
    expect(names()).toEqual([
      ['Green', ['player-c 0', 'player-d2 (benched) 1']],
      ['player-e', ['player-e 0']],
    ]);
    roster.replaceAll([{ id: 'c-f', name: 'player-f', color: '#22c55e', members: [{ id: 'm-f', name: 'player-f', source: null, enabled: true, points: [] }] }]);
    await settle();
    expect(names()).toEqual([['player-f', ['player-f 0']]]);
    expect(roster.competitors.length).toBe(0);

    await page.release();
    expect(roster.competitors.map((c) => c.name)).toEqual(['player-f']);
    expect(names()).toEqual([['player-f', ['player-f 0']]]);

    // and cleared, held again
    roster.clear();
    await settle();
    expect(page.held()).toBe(1);
    expect(roster.competitors.length).toBe(1);
    expect(kv.get(KEY)).toEqual([]);
    await page.release();
    expect(kv.get(KEY)).toEqual([]);
  });

  it('with nothing held, a save is in the turn of its write, as before', async () => {
    const roster = await labRoster(KEY);
    roster.addSingle({ name: 'player-a' });
    await Promise.resolve();
    expect(names()).toEqual([['player-a', ['player-a 0']]]);
  });
});
