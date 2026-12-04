// The Datasets components' seams, which the equivalence goldens can't isolate (there each case has
// one roster, one polygon filter and one set of services):
// - the rosters: each component reads and changes only the roster it's given, under
//   the store's own names; TeamManagementModal's rows get theirs through the file's own context, so
//   two modals with two rosters never cross;
// - the services (D45): which components need a provider; pasted names and team rows are matched
//   against services.sources (fetchUserList, then fetchUserPoints for the matched ids: @tpg-kit/import's
//   PlayerSource built from it), and the inline add reads the same two;
// - the label (D24, the owner's decision): a member's player dataset reads "Player · <name>";
// - the entry's exports.
import { MemoryRouter } from '@solidjs/router';
import type { ClosestGroup, ClosestPlayer, Team } from '@tpg-kit/geo';
import type { User } from '@tpg-kit/import';
import type { JSX } from 'solid-js';
import { createStore } from 'solid-js/store';
import { render } from 'solid-js/web';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { deterministicIds } from './datasets.cases.test-utils';
import { $$, click, key, paste, typeInto } from './equiv.test-utils';
import {
  DatasetsPlayers,
  DatasetsTeams,
  EntityCard,
  type GroupsRoster,
  type PlayersPolygonFilter,
  type PlayersRoster,
  ServicesProvider,
  TeamManagementModal,
  type TeamsRoster,
} from './index';
import { createMockServices } from './mock';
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
const mount = (view: () => unknown) => {
  const root = document.createElement('div');
  document.body.append(root);
  // biome-ignore lint/suspicious/noExplicitAny: a test view returns whatever JSX it builds.
  return render(view as any, root);
};
const under = (services: Services, view: () => JSX.Element) =>
  mount(() => <MemoryRouter root={() => <ServicesProvider services={services}>{view()}</ServicesProvider>} />);
const NO_PROVIDER = /useServices\(\) found no <ServicesProvider>/;
const textOf = (selector: string) => $$(selector).map((e) => e.textContent?.trim());

// ─── minimal rosters: a store and every call, by name ───

function players(seed: ClosestPlayer[] = []): PlayersRoster & { calls: string[] } {
  const [list, setList] = createStore<ClosestPlayer[]>(seed);
  const calls: string[] = [];
  return {
    calls,
    players: list,
    setPlayers: ((...a: unknown[]) => {
      calls.push('setPlayers');
      // biome-ignore lint/suspicious/noExplicitAny: SetStoreFunction's overloads, forwarded.
      (setList as any)(...a);
    }) as PlayersRoster['setPlayers'],
    addPlayer: (p) => {
      calls.push(`addPlayer ${p?.name ?? ''}`);
      const player = p ?? { id: `new-${list.length}`, name: 'Player', color: '#808080', data: { source: null, name: '', points: [] } };
      setList((l) => [...l, player]);
      return player;
    },
    removePlayer: (id) => {
      calls.push(`removePlayer ${id}`);
      setList((l) => l.filter((p) => p.id !== id));
    },
    updatePlayer: (id, data) => {
      calls.push(`updatePlayer ${id} ${data.points?.length ?? '-'}`);
      setList(
        (p) => p.id === id,
        'data',
        (d) => ({ ...d, ...data }),
      );
    },
    savePlayersToStorage: () => calls.push('savePlayersToStorage'),
  };
}
function teams(seed: Team[] = []): TeamsRoster & { calls: string[] } {
  const [list, setList] = createStore<Team[]>(seed);
  const calls: string[] = [];
  return {
    calls,
    teams: list,
    setTeams: ((...a: unknown[]) => {
      calls.push('setTeams');
      // biome-ignore lint/suspicious/noExplicitAny: SetStoreFunction's overloads, forwarded.
      (setList as any)(...a);
    }) as TeamsRoster['setTeams'],
    addTeam: (t) => {
      calls.push('addTeam');
      const team = t ?? {
        id: `team-${list.length}`,
        name: 'Team',
        color: '#808080',
        playerA: { source: null, name: '', points: [] },
        playerB: { source: null, name: '', points: [] },
      };
      setList((l) => [...l, team]);
      return team;
    },
    removeTeam: (id) => calls.push(`removeTeam ${id}`),
    updateTeamPlayer: (id, which) => calls.push(`updateTeamPlayer ${id} ${which}`),
    saveTeamsToStorage: () => calls.push('saveTeamsToStorage'),
  };
}
function groups(seed: ClosestGroup[]): GroupsRoster & { calls: string[] } {
  const [list, setList] = createStore<ClosestGroup[]>(seed);
  const calls: string[] = [];
  const log =
    (name: string) =>
    (...a: unknown[]) =>
      void calls.push(`${name} ${a.filter((x) => typeof x === 'string').join(' ')}`.trim());
  return {
    calls,
    groups: list,
    setGroups: ((...a: unknown[]) => {
      calls.push('setGroups');
      // biome-ignore lint/suspicious/noExplicitAny: SetStoreFunction's overloads, forwarded.
      (setList as any)(...a);
    }) as GroupsRoster['setGroups'],
    addGroup: (g) => {
      calls.push('addGroup');
      return g ?? list[0];
    },
    removeGroup: log('removeGroup'),
    renameGroup: log('renameGroup'),
    addMemberToGroup: (groupId, m) => {
      calls.push(`addMemberToGroup ${groupId} ${m?.name ?? ''}`);
      return m ?? list[0].members[0];
    },
    removeMemberFromGroup: log('removeMemberFromGroup'),
    toggleMemberEnabled: log('toggleMemberEnabled'),
    renameMember: log('renameMember'),
    updateMemberData: log('updateMemberData'),
    reassignGroupColors: log('reassignGroupColors'),
    saveGroupsToStorage: log('saveGroupsToStorage'),
  };
}
/** A polygon filter that's off; applyPolygonFilter counts its calls. */
function filterOff(): PlayersPolygonFilter & { applied: number } {
  const f = {
    applied: 0,
    polygonFilterData: () => null,
    polygonFilterFileName: () => null,
    polygonFilterVisible: () => false,
    setPolygonFilterVisible: () => {},
    polygonFilterLoading: () => false,
    polygonFilterActive: () => false,
    polygonFilterMode: () => 'inside' as const,
    setPolygonFilterMode: () => {},
    promptPolygonFilterUpload: () => {},
    clearPolygonFilter: () => {},
    loadPolygonFilterFromMyMaps: async () => {},
    applyPolygonFilter: (points: ClosestPlayer['data']['points']) => {
      f.applied++;
      return points;
    },
  };
  return f;
}

const EIFFEL = { lat: 48.8584, lng: 2.2945 };
const player = (id: string, name: string, points = [EIFFEL]): ClosestPlayer => ({ id, name, color: '#808080', data: { source: 'csv', name, points } });
const user = (name: string): User => ({ discord_id: `elsewhere:${name}`, name, username: name, pointCount: 1 });
/** Services whose user list is `list` (and whose points say which id they were asked for), with every call logged. */
function sourcesOf(list: User[]) {
  const asked: string[] = [];
  const { services } = createMockServices();
  const s: Services = {
    ...services,
    sources: {
      ...services.sources,
      fetchUserList: async () => {
        asked.push('fetchUserList');
        return list;
      },
      fetchUserPoints: async (id) => {
        asked.push(`fetchUserPoints ${id}`);
        return [{ lat: 1, lng: 2, description: id }];
      },
    },
  };
  return { services: s, asked };
}
const smart = (placeholder: string) => $$('input').find((e) => e.getAttribute('placeholder') === placeholder) as HTMLInputElement;
const row = (label: string) =>
  $$('.z-\\[9999\\] div.cursor-pointer').find((d) => d.querySelector('div.text-sm')?.textContent?.trim() === label) as HTMLElement | undefined;

describe('what needs the services', () => {
  it('DatasetsPlayers, DatasetsTeams and TeamManagementModal throw without a provider', () => {
    expect(() => mount(() => <MemoryRouter root={() => <DatasetsPlayers roster={players()} polygonFilter={filterOff()} />} />)).toThrow(NO_PROVIDER);
    expect(() => mount(() => <MemoryRouter root={() => <DatasetsTeams roster={teams()} polygonFilter={filterOff()} />} />)).toThrow(NO_PROVIDER);
    expect(() => mount(() => <TeamManagementModal isOpen onClose={() => {}} roster={groups([])} />)).toThrow(NO_PROVIDER);
  });

  it('EntityCard needs none: it reads only its props', () => {
    const calls: string[] = [];
    const dispose = mount(() => (
      <EntityCard name="player-a" color="#808080" summary="3 pts" isCollapsed onToggle={() => calls.push('toggle')} onRemove={() => calls.push('remove')}>
        <p>body</p>
      </EntityCard>
    ));
    expect(textOf('span')).toEqual(['player-a', '3 pts']);
    click(document.querySelector('button'));
    expect(calls).toEqual(['remove']);
    dispose();
  });
});

describe('the rosters: each component reads and changes only its own', () => {
  it('two DatasetsPlayers, two rosters and two filters', async () => {
    const a = players([player('a-1', 'Alpha'), player('a-2', 'Beta')]);
    const b = players([player('b-1', 'Gamma')]);
    const fa = filterOff();
    const fb = filterOff();
    const { services } = createMockServices();
    const dispose = under(services, () => (
      <>
        <DatasetsPlayers storageKey="a" roster={a} polygonFilter={fa} />
        <DatasetsPlayers storageKey="b" roster={b} polygonFilter={fb} />
      </>
    ));
    await settle();
    expect(textOf('span.flex-1')).toEqual(['Alpha', 'Beta', 'Gamma']);
    // the second card's remove button
    click($$('div.border-l-4')[1].querySelector('button'));
    expect(a.calls).toEqual(['removePlayer a-2']);
    expect(b.calls).toEqual([]);
    // a blank player, from the second smart input
    const inputs = $$('input').filter((e) => e.getAttribute('placeholder')?.startsWith('Add player'));
    (inputs[1] as HTMLElement).focus();
    await settle();
    click(row('Add a blank player') ?? null);
    expect(b.calls).toEqual(['addPlayer ']);
    expect(a.calls).toEqual(['removePlayer a-2']);
    // the filter isn't on, so neither header ran its applyPolygonFilter
    expect([fa.applied, fb.applied]).toEqual([0, 0]);
    dispose();
  });

  it('two DatasetsTeams, two rosters', async () => {
    const a = teams();
    const b = teams();
    const { services } = createMockServices();
    const dispose = under(services, () => (
      <>
        <DatasetsTeams roster={a} polygonFilter={filterOff()} />
        <DatasetsTeams roster={b} polygonFilter={filterOff()} />
      </>
    ));
    const inputs = $$('input').filter((e) => e.getAttribute('placeholder')?.startsWith('Add team'));
    (inputs[0] as HTMLElement).focus();
    await settle();
    click(row('Add a blank team') ?? null);
    expect(a.calls).toEqual(['addTeam']);
    expect(b.calls).toEqual([]);
    dispose();
  });

  it('two TeamManagementModals: each one’s rows (GroupRow, MemberRow, AddMemberInline) act on its own roster', async () => {
    const seed = (tag: string): ClosestGroup[] => [
      {
        id: `${tag}-g`,
        name: `Team ${tag}`,
        color: '#808080',
        members: [{ id: `${tag}-m`, name: `member ${tag}`, enabled: true, data: { source: null, name: '', points: [] } }],
      },
    ];
    const a = groups(seed('a'));
    const b = groups(seed('b'));
    const { services } = sourcesOf([user('player-q')]);
    const dispose = under(services, () => (
      <>
        <TeamManagementModal isOpen onClose={() => {}} roster={a} />
        <TeamManagementModal isOpen onClose={() => {}} roster={b} />
      </>
    ));
    await settle();
    const dialogs = $$('[role="dialog"]');
    expect(dialogs.map((d) => d.querySelector('div.border-l-4 span.flex-1')?.textContent)).toEqual(['Team a', 'Team b']);
    // in the second modal: remove its team, toggle its member, add a member inline
    click(dialogs[1].querySelector('button[title="Remove team"]'));
    click(dialogs[1].querySelector('button[title="Click to disable"]'));
    const add = dialogs[1].querySelector('input[placeholder="Add member by username..."]') as HTMLInputElement;
    deterministicIds();
    typeInto(add, 'player-q');
    key(add, 'Enter');
    await settle();
    expect(b.calls).toEqual(['removeGroup b-g', 'toggleMemberEnabled b-g b-m', 'addMemberToGroup b-g player-q', 'updateMemberData b-g id-1']);
    expect(a.calls).toEqual([]);
    dispose();
  });
});

describe('matching goes through services.sources (the PlayerSource built from it)', () => {
  it('DatasetsPlayers: a pasted name list, then adding the matches', async () => {
    const { services, asked } = sourcesOf([user('player-q'), user('player-r')]);
    const roster = players();
    const dispose = under(services, () => <DatasetsPlayers roster={roster} polygonFilter={filterOff()} />);
    const input = smart('Add player — search, or paste a thread / name list');
    input.focus();
    paste(input, 'player-q\nplayer-r');
    typeInto(input, 'player-qplayer-r');
    await settle(400);
    expect(asked).toEqual(['fetchUserList']);
    click(row('Add 2 matched players') ?? null);
    await settle();
    expect(asked).toEqual(['fetchUserList', 'fetchUserPoints elsewhere:player-q', 'fetchUserPoints elsewhere:player-r']);
    expect(roster.players.map((p) => [p.data.discordId, p.data.points[0]?.description])).toEqual([
      ['elsewhere:player-q', 'elsewhere:player-q'],
      ['elsewhere:player-r', 'elsewhere:player-r'],
    ]);
    dispose();
  });

  it('DatasetsTeams: pasted team rows, then adding them', async () => {
    const { services, asked } = sourcesOf([user('player-q'), user('player-r')]);
    const roster = teams();
    const dispose = under(services, () => <DatasetsTeams roster={roster} polygonFilter={filterOff()} />);
    const input = smart('Add team — paste rows (two names each)');
    input.focus();
    paste(input, 'player-q\tplayer-r');
    typeInto(input, 'player-q\tplayer-r');
    await settle(400);
    click(row('Add 1 team') ?? null);
    await settle();
    expect(asked).toEqual(['fetchUserList', 'fetchUserPoints elsewhere:player-q', 'fetchUserPoints elsewhere:player-r']);
    expect(roster.teams.map((t) => [t.playerA.discordId, t.playerB.discordId])).toEqual([['elsewhere:player-q', 'elsewhere:player-r']]);
    dispose();
  });

  it('TeamManagementModal: the sheet import and the inline add', async () => {
    const { services, asked } = sourcesOf([user('player-q'), user('player-r')]);
    const roster = groups([{ id: 'g', name: 'Team 1', color: '#808080', members: [] }]);
    const dispose = under(services, () => <TeamManagementModal isOpen onClose={() => {}} roster={roster} />);
    deterministicIds();
    typeInto(document.querySelector('textarea'), 'player-q\tplayer-r');
    await settle();
    expect(asked).toEqual(['fetchUserList']);
    click($$('button').find((b) => b.textContent?.trim() === 'Import 1 Teams (replaces current)') ?? null);
    await settle();
    expect(asked).toEqual(['fetchUserList', 'fetchUserPoints elsewhere:player-q', 'fetchUserPoints elsewhere:player-r']);
    expect(roster.groups.map((g) => g.members.map((m) => m.data.discordId))).toEqual([['elsewhere:player-q', 'elsewhere:player-r']]);
    const add = document.querySelector('input[placeholder="Add member by username..."]') as HTMLInputElement;
    typeInto(add, 'player-r');
    key(add, 'Enter');
    await settle();
    expect(asked.slice(3)).toEqual(['fetchUserList', 'fetchUserPoints elsewhere:player-r']);
    dispose();
  });
});

describe('the label (D24, the owner’s decision): a member’s player dataset', () => {
  it('reads "Player · <name>"; the CSV and community ones are as they were', async () => {
    const data = (source: 'user' | 'csv' | 'community', name: string) => ({ source, name, points: [EIFFEL] });
    const roster = groups([
      {
        id: 'g',
        name: 'Team 1',
        color: '#808080',
        members: [
          { id: 'm1', name: 'one', enabled: true, data: data('user', 'player-a') },
          { id: 'm2', name: 'two', enabled: true, data: data('csv', 'Harbours') },
          { id: 'm3', name: 'three', enabled: true, data: data('community', 'Player F') },
          { id: 'm4', name: 'four', enabled: true, data: { source: 'user', name: 'player-b', points: [] } },
        ],
      },
    ]);
    const { services } = createMockServices();
    const dispose = under(services, () => <TeamManagementModal isOpen onClose={() => {}} roster={roster} />);
    for (const b of $$('button[title="Expand to change data source"]')) click(b);
    await settle();
    // a member without points shows no current dataset
    expect(textOf('div.text-\\[10px\\].text-text-muted').filter((t) => t?.startsWith('Current:'))).toEqual([
      'Current: Player · player-a',
      'Current: CSV · Harbours',
      'Current: Community · Player F',
    ]);
    dispose();
  });
});

describe('the entry', () => {
  it('@tpg-kit/widgets exports the Datasets components', async () => {
    const widgets = await import('./index');
    for (const name of ['DatasetsPlayers', 'DatasetsTeams', 'EntityCard', 'TeamManagementModal'])
      expect(typeof (widgets as Record<string, unknown>)[name], name).toBe('function');
  });
});
