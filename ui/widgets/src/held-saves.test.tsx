// A save made while Solid holds the tick (docs/solid.md, "held"): a page with an on-screen async memo
// that reads the targets, or the roster, asks again for an edit, and until its answer lands the store
// shows the list from before the edit. No page of the site has such a memo over them today; a tool
// that puts a <Loading> over its targets or its roster would. What is saved must be the edit all the
// same:
// - createTargetStore saves the list as its newest write left it, a microtask behind the write as
//   ever: without waiting for the answer, also for a second edit a tick later, still held, and for a
//   page's own saveTargets();
// - the roster cards and the Manage Teams modal leave saving to the roster, whose save reads the
//   roster's store (a page's store module): they ask for it once their write has landed, so it is
//   never the list from before the write that gets saved.
import type { ClosestGroup, ClosestPlayer, Team } from '@tpg-kit/geo';
import type { User } from '@tpg-kit/import';
import { type JSX, render } from '@solidjs/web';
import { createMemo, createStore, flush, Loading } from 'solid-js';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { $$, click, paste, typeInto } from './equiv.test-utils';
import {
  createTargetStore,
  DatasetsPlayers,
  DatasetsTeams,
  type GroupsRoster,
  type PlayersPolygonFilter,
  type PlayersRoster,
  ServicesProvider,
  TeamManagementModal,
  type TeamsRoster,
  type WidgetStorage,
} from './index';
import { createMockServices } from './mock';
import { routed } from './router.test-utils';
import type { Services } from './services';

beforeAll(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  // the pickers' country-map preload, without a geocoder platform here
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterAll(() => vi.restoreAllMocks());
afterEach(() => {
  document.body.innerHTML = '';
  document.body.removeAttribute('style');
  localStorage.clear();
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

const EIFFEL = '48.8584, 2.2945';
const COLOSSEUM = '41.8902, 12.4922';

describe('createTargetStore, while the tick is held', () => {
  function memory(): { storage: WidgetStorage; saved: () => unknown } {
    const map = new Map<string, string>();
    return {
      storage: { getItem: (key) => map.get(key) ?? null, setItem: (key, value) => void map.set(key, value), removeItem: (key) => void map.delete(key) },
      saved: () => JSON.parse(map.get('tpg_held_targets') ?? 'null'),
    };
  }

  it('saves an edit at once, the next one too, and what a page’s own saveTargets() saves is the same list', async () => {
    const { storage, saved } = memory();
    const hold = holding();
    let store!: ReturnType<typeof createTargetStore>;
    function Page() {
      store = createTargetStore('tpg_held', storage);
      // what a page's analysis could be: asked again for every change of the targets
      return <hold.Held read={() => store.validTargets().length} />;
    }
    const dispose = mount(() => <Page />);
    await settle();
    const first = store.targets[0].id;

    store.updateTargetInput(first, EIFFEL);
    await settle();
    // held: the store still shows the list from before the edit
    expect(hold.held()).toBe(1);
    expect(store.targets.map((t) => t.input)).toEqual(['']);
    expect(saved()).toEqual([{ id: first, input: EIFFEL, lineEndInput: '' }]);

    // a tick later, still held: another target, and a line end on the first
    const added = store.addTarget();
    store.updateTargetInput(added.id, COLOSSEUM);
    store.updateTargetLineEnd(first, COLOSSEUM);
    await settle();
    const both = [
      { id: first, input: EIFFEL, lineEndInput: COLOSSEUM },
      { id: added.id, input: COLOSSEUM, lineEndInput: '' },
    ];
    expect(store.targets.map((t) => t.input)).toEqual(['']);
    expect(saved()).toEqual(both);

    // a page that saves by itself, still held
    storage.removeItem('tpg_held_targets');
    store.saveTargets();
    expect(saved()).toEqual(both);

    await hold.release();
    expect(store.targets.map((t) => [t.input, t.lineEndInput])).toEqual([
      [EIFFEL, COLOSSEUM],
      [COLOSSEUM, ''],
    ]);
    expect(saved()).toEqual(both);
    dispose();
  });

  it('counts its targets the same way: of two targets, a held remove and then another leave one', async () => {
    const { storage, saved } = memory();
    const hold = holding();
    let store!: ReturnType<typeof createTargetStore>;
    function Page() {
      store = createTargetStore('tpg_held', storage);
      return <hold.Held read={() => store.targets.length} />;
    }
    const dispose = mount(() => <Page />);
    await settle();
    const first = store.targets[0].id;
    const second = store.addTarget().id;
    await settle();
    await hold.release();
    expect(store.targets.map((t) => t.id)).toEqual([first, second]);

    store.removeTarget(first);
    await settle();
    expect(hold.held()).toBe(1);
    // held: the store still shows both, and the second is the last one left
    expect(store.targets.map((t) => t.id)).toEqual([first, second]);
    store.removeTarget(second);
    await settle();
    expect(saved()).toEqual([{ id: second, input: '', lineEndInput: '' }]);
    await hold.release();
    expect(store.targets.map((t) => t.id)).toEqual([second]);
    expect(saved()).toEqual([{ id: second, input: '', lineEndInput: '' }]);
    dispose();
  });
});

// ─── the rosters: a store each, saved the way a page's store module saves it ───

const user = (name: string): User => ({ discord_id: `elsewhere:${name}`, name, username: name, pointCount: 1 });
/** Services whose user list is `list`, each player with one point. */
function sourcesOf(list: User[]): Services {
  const { services } = createMockServices();
  return {
    ...services,
    sources: { ...services.sources, fetchUserList: async () => list, fetchUserPoints: async (id) => [{ lat: 1, lng: 2, description: id }] },
  };
}
const unused = () => {
  throw new Error('not part of these tests');
};
/** Each save's list, read from the roster's store when the save is asked for. */
function playersRoster(seed: ClosestPlayer[] = []): PlayersRoster & { saved: string[][] } {
  const [players, setPlayers] = createStore<ClosestPlayer[]>(seed);
  const saved: string[][] = [];
  return {
    saved,
    players,
    setPlayers,
    addPlayer: unused,
    removePlayer: unused,
    updatePlayer: unused,
    savePlayersToStorage: () => saved.push(players.map((p) => p.data.name)),
  };
}
function teamsRoster(): TeamsRoster & { saved: string[][] } {
  const [teams, setTeams] = createStore<Team[]>([]);
  const saved: string[][] = [];
  return {
    saved,
    teams,
    setTeams,
    addTeam: unused,
    removeTeam: unused,
    updateTeamPlayer: unused,
    saveTeamsToStorage: () => saved.push(teams.map((t) => `${t.playerA.name} + ${t.playerB.name}`)),
  };
}
function groupsRoster(): GroupsRoster & { saved: string[][] } {
  const [groups, setGroups] = createStore<ClosestGroup[]>([]);
  const saved: string[][] = [];
  return {
    saved,
    groups,
    setGroups,
    addGroup: unused,
    removeGroup: unused,
    renameGroup: unused,
    addMemberToGroup: unused,
    removeMemberFromGroup: unused,
    toggleMemberEnabled: unused,
    renameMember: unused,
    updateMemberData: unused,
    reassignGroupColors: () => {},
    saveGroupsToStorage: () => saved.push(groups.map((g) => g.members.map((m) => m.data.name).join(' + '))),
  };
}
const filterOff = (): PlayersPolygonFilter => ({
  polygonFilterData: () => null,
  polygonFilterFileName: () => null,
  polygonFilterVisible: () => false,
  setPolygonFilterVisible: () => {},
  polygonFilterLoading: () => false,
  polygonFilterActive: () => false,
  polygonFilterMode: () => 'inside',
  setPolygonFilterMode: () => {},
  promptPolygonFilterUpload: () => {},
  clearPolygonFilter: () => {},
  loadPolygonFilterFromMyMaps: async () => {},
  applyPolygonFilter: (points) => points,
});

describe('the rosters’ saves, while the tick is held', () => {
  const under = (services: Services, view: () => JSX.Element) => mount(() => routed(() => <ServicesProvider services={services}>{view()}</ServicesProvider>));
  const smart = (placeholder: string) => $$('input').find((e) => e.getAttribute('placeholder') === placeholder) as HTMLInputElement;
  /** Pastes text as a browser does: the paste event carries it whole, the field shows it without line breaks. */
  const pasteText = (input: Element | null, text: string) => {
    paste(input, text);
    typeInto(input, text.replace(/[\r\n]/g, ''));
  };
  const row = (label: string) => $$('.z-\\[9999\\] div.cursor-pointer').find((d) => d.querySelector('div.text-sm')?.textContent?.trim() === label) ?? null;
  const button = (text: string) => $$('button').find((b) => b.textContent?.trim() === text) ?? null;
  /** Two messages with a photo and a coordinate each. */
  const THREAD = ['player-a — Today at 2:47 PM', EIFFEL, 'Image', 'player-b — Today at 2:48 PM', COLOSSEUM, 'Image'].join('\n');
  const player = (name: string): ClosestPlayer => ({ id: `id-${name}`, name, color: '#808080', data: { source: 'csv', name, points: [] } });
  /** Past the matchers' 300 ms wait. */
  const MATCHED = 400;

  it.each([
    ['appended', [], 'Add 2 players from thread', ['player-a', 'player-b']],
    ['replacing the roster', [player('player-z')], 'Replace roster with the 2 players', ['player-a', 'player-b']],
    ['appended to a roster', [player('player-z')], 'Add 2 players from thread', ['player-z', 'player-a', 'player-b']],
  ])('DatasetsPlayers, a pasted thread %s: the roster is saved with the players in it, when they land', async (_how, seed, label, names) => {
    const hold = holding();
    const roster = playersRoster(seed);
    const before = roster.players.map((p) => p.data.name);
    const dispose = under(createMockServices().services, () => (
      <>
        <hold.Held read={() => roster.players.length + roster.players.map((p) => p.id).join()} />
        <DatasetsPlayers roster={roster} polygonFilter={filterOff()} />
      </>
    ));
    await settle();
    const input = smart('Add player — search, or paste a thread / name list');
    input.focus();
    pasteText(input, THREAD);
    flush();
    click(row(label));
    await settle();
    // held: the roster's store still shows the list from before, which is never what gets saved
    expect(hold.held()).toBe(1);
    expect(roster.players.map((p) => p.data.name)).toEqual(before);
    expect(roster.saved).toEqual([]);
    await hold.release();
    expect(roster.players.map((p) => p.data.name)).toEqual(names);
    expect(roster.saved).toEqual([names]);
    dispose();
  });

  it('DatasetsTeams, pasted rows added: the same', async () => {
    const hold = holding();
    const roster = teamsRoster();
    const dispose = under(sourcesOf([user('player-q'), user('player-r')]), () => (
      <>
        <hold.Held read={() => roster.teams.length} />
        <DatasetsTeams roster={roster} polygonFilter={filterOff()} />
      </>
    ));
    await settle();
    const input = smart('Add team — paste rows (two names each)');
    input.focus();
    pasteText(input, 'player-q\tplayer-r');
    await settle(MATCHED);
    click(row('Add 1 team'));
    await settle();
    expect(hold.held()).toBe(1);
    expect(roster.teams.length).toBe(0);
    expect(roster.saved).toEqual([]);
    await hold.release();
    expect(roster.saved).toEqual([['player-q + player-r']]);
    dispose();
  });

  it('TeamManagementModal, a sheet imported: the same', async () => {
    const hold = holding();
    const roster = groupsRoster();
    const dispose = under(sourcesOf([user('player-q'), user('player-r')]), () => (
      <>
        <hold.Held read={() => roster.groups.length} />
        <TeamManagementModal isOpen onClose={() => {}} roster={roster} />
      </>
    ));
    await settle();
    typeInto(document.querySelector('textarea'), 'player-q\tplayer-r');
    await settle();
    click(button('Import 1 Teams (replaces current)'));
    await settle();
    expect(hold.held()).toBe(1);
    expect(roster.groups.length).toBe(0);
    expect(roster.saved).toEqual([]);
    await hold.release();
    expect(roster.saved).toEqual([['player-q + player-r']]);
    dispose();
  });

  it('with nothing held, each is saved in the turn of its write, as before', async () => {
    const roster = playersRoster();
    const dispose = under(createMockServices().services, () => <DatasetsPlayers roster={roster} polygonFilter={filterOff()} />);
    const input = smart('Add player — search, or paste a thread / name list');
    input.focus();
    pasteText(input, THREAD);
    flush();
    click(row('Add 2 players from thread'));
    // a promise's turn later: no timer has run
    await Promise.resolve();
    expect(roster.saved).toEqual([['player-a', 'player-b']]);
    dispose();
  });
});
