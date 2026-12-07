// The Datasets components in orders the equivalence cases don't play (there a case mounts once and
// every answer comes back in the turn it was asked):
// - TeamManagementModal opened more than once: its import card starts folded by whether there are
//   teams as the modal OPENS (Modal makes its content at each opening), and never folds itself while
//   it is open, also when its own import lands;
// - the roster cards' matching overtaken: a first paste whose player list answers after a second
//   paste's. The newest question wins: its matches are listed, and the matching is over when IT is
//   answered. The overtaken answer changes nothing;
// - the players card opened twice in one task (two focus events before Solid flushes): the players
//   are asked for once.
import type { ClosestGroup, ClosestPlayer, Team } from '@tpg-kit/geo';
import type { User } from '@tpg-kit/import';
import { type JSX, render } from '@solidjs/web';
import { setUiPlatform } from '@tpg-kit/ui';
import { createSignal, createStore, flush } from 'solid-js';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { $$, click, paste, typeInto } from './equiv.test-utils';
import {
  DatasetsPlayers,
  DatasetsTeams,
  type GroupsRoster,
  type PlayersPolygonFilter,
  type PlayersRoster,
  ServicesProvider,
  TeamManagementModal,
  type TeamsRoster,
} from './index';
import { createMockServices } from './mock';
import { routed } from './router.test-utils';
import type { Services } from './services';

beforeAll(() => {
  // Card remembers a clicked header in the ui platform's storage.
  setUiPlatform({ storage: localStorage });
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  // the pickers' country-map preload, without a geocoder platform here
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterAll(() => {
  vi.restoreAllMocks();
  setUiPlatform(null);
});
afterEach(() => {
  document.body.innerHTML = '';
  document.body.removeAttribute('style');
  localStorage.clear();
});

const settle = (ms = 30) => new Promise<void>((r) => setTimeout(r, ms));
const under = (services: Services, view: () => JSX.Element) => {
  const root = document.createElement('div');
  document.body.append(root);
  return render(() => routed(() => <ServicesProvider services={services}>{view()}</ServicesProvider>), root);
};
const button = (text: string) => $$('button').find((b) => b.textContent?.trim() === text) ?? null;
const user = (name: string): User => ({ discord_id: `elsewhere:${name}`, name, username: name, pointCount: 1 });
/**
 * Services whose user list is `list`, each player with one point. The first time the list is asked
 * for it answers only once `release()` is called (`holdFirst`); every later time, at once.
 */
function sourcesOf(list: User[], o: { holdFirst?: boolean } = {}) {
  const { services } = createMockServices();
  let asked = 0;
  let release = () => {};
  const first = new Promise<void>((r) => {
    release = r;
  });
  const s: Services = {
    ...services,
    sources: {
      ...services.sources,
      fetchUserList: async () => {
        if (++asked === 1 && o.holdFirst) await first;
        return list;
      },
      fetchUserPoints: async (id) => [{ lat: 1, lng: 2, description: id }],
    },
  };
  return { services: s, asked: () => asked, release };
}

// ─── a page's groups: a store, and what the modal's own buttons need of it ───

const group = (id: string, name: string): ClosestGroup => ({ id, name, color: '#808080', members: [] });
function groupsRoster(seed: ClosestGroup[] = []): GroupsRoster {
  const [groups, setGroups] = createStore<ClosestGroup[]>(seed);
  let made = 0;
  const unused = () => {
    throw new Error('not part of these tests');
  };
  return {
    groups,
    setGroups,
    addGroup: (g) => {
      const added = g ?? group(`new-${++made}`, `Team ${made}`);
      setGroups((list) => {
        list.push(added);
      });
      return added;
    },
    removeGroup: (id) => {
      setGroups((list) => {
        const at = list.findIndex((g) => g.id === id);
        if (at !== -1) list.splice(at, 1);
      });
    },
    renameGroup: unused,
    addMemberToGroup: unused,
    removeMemberFromGroup: unused,
    toggleMemberEnabled: unused,
    renameMember: unused,
    updateMemberData: unused,
    reassignGroupColors: () => {},
    saveGroupsToStorage: () => {},
  };
}

describe('TeamManagementModal: the import card, at each opening', () => {
  /** The modal over `roster`, closed, with the page's switch for it. */
  function page(roster: GroupsRoster, services = createMockServices().services) {
    const [isOpen, setIsOpen] = createSignal(false);
    const dispose = under(services, () => <TeamManagementModal isOpen={isOpen()} onClose={() => setIsOpen(false)} roster={roster} />);
    flush();
    const show = (open: boolean) => {
      setIsOpen(open);
      flush();
    };
    return { dispose, open: () => show(true), close: () => show(false) };
  }
  const sheet = () => document.querySelector('textarea');
  /** Whether the import card is folded: its body stays mounted, out of sight. */
  const importFolded = () => {
    const body = sheet()?.closest('div.px-4.py-3');
    if (!body) throw new Error('the modal is not open');
    return body.classList.contains('hidden');
  };
  const teamsShown = () => $$('div.border-l-4').length;

  it('no teams when the page mounts, a team by the next opening: open the first time, folded the second', () => {
    const roster = groupsRoster();
    const modal = page(roster);
    expect(sheet()).toBeNull();
    modal.open();
    expect(importFolded()).toBe(false);
    // A team arrives while the card is open: the card stays as it was made.
    click(button('+ Add Empty Team'));
    flush();
    expect(teamsShown()).toBe(1);
    expect(importFolded()).toBe(false);
    modal.close();
    expect(sheet()).toBeNull();
    modal.open();
    expect(teamsShown()).toBe(1);
    expect(importFolded()).toBe(true);
    modal.dispose();
  });

  it('a team when the page mounts, none by the next opening: folded the first time, open the second', () => {
    const roster = groupsRoster([group('g-1', 'Team 1')]);
    const modal = page(roster);
    modal.open();
    expect(importFolded()).toBe(true);
    click(document.querySelector('button[title="Remove team"]'));
    flush();
    expect(teamsShown()).toBe(0);
    expect(importFolded()).toBe(true);
    modal.close();
    modal.open();
    expect(importFolded()).toBe(false);
    modal.dispose();
  });

  it('stays open when its own import lands and the first teams appear', async () => {
    const roster = groupsRoster();
    const modal = page(roster, sourcesOf([user('player-q'), user('player-r')]).services);
    modal.open();
    typeInto(sheet(), 'player-q\tplayer-r');
    await settle();
    click(button('Import 1 Teams (replaces current)'));
    await settle();
    expect(roster.groups.map((g) => g.members.map((m) => m.data.discordId))).toEqual([['elsewhere:player-q', 'elsewhere:player-r']]);
    expect(teamsShown()).toBe(1);
    expect(importFolded()).toBe(false);
    modal.dispose();
  });

  it('a header that was clicked is remembered, whatever the teams are at an opening', () => {
    const roster = groupsRoster([group('g-1', 'Team 1')]);
    const modal = page(roster);
    modal.open();
    expect(importFolded()).toBe(true);
    click(
      $$('h3')
        .find((h) => h.textContent === 'Import from Excel')
        ?.closest('div.cursor-pointer') ?? null,
    );
    flush();
    expect(importFolded()).toBe(false);
    expect(localStorage.getItem('tpg_collapse_closest_group_import')).toBe('false');
    modal.close();
    modal.open();
    expect(importFolded()).toBe(false);
    modal.dispose();
  });
});

// ─── a page's players and teams: a store each, and what the cards' smart input needs of it ───

function playersRoster(): PlayersRoster {
  const [players, setPlayers] = createStore<ClosestPlayer[]>([]);
  const unused = () => {
    throw new Error('not part of these tests');
  };
  return { players, setPlayers, addPlayer: unused, removePlayer: unused, updatePlayer: unused, savePlayersToStorage: () => {} };
}
function teamsRoster(): TeamsRoster {
  const [teams, setTeams] = createStore<Team[]>([]);
  const unused = () => {
    throw new Error('not part of these tests');
  };
  return { teams, setTeams, addTeam: unused, removeTeam: unused, updateTeamPlayer: unused, saveTeamsToStorage: () => {} };
}
/** A polygon filter that is off. */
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

describe('the roster cards: a match answered after a newer one', () => {
  const smart = (placeholder: string) => $$('input').find((e) => e.getAttribute('placeholder') === placeholder) as HTMLInputElement;
  /** Pastes text as a browser does: the paste event carries it whole, the field shows it without line breaks. */
  const pasteText = (input: Element, text: string) => {
    paste(input, text);
    typeInto(input, text.replace(/[\r\n]/g, ''));
  };
  /** What the open smart input lists: each row's label and the line under it, and the hint below them. */
  const listed = () => {
    const list = document.querySelector('.z-\\[9999\\]');
    return {
      rows: [...(list?.querySelectorAll('div.cursor-pointer') ?? [])].map((row) => [
        row.querySelector('div.text-sm')?.textContent?.trim(),
        row.querySelector('div.text-\\[11px\\]')?.textContent?.trim(),
      ]),
      hint: list?.querySelector(':scope > div.text-xs.text-text-muted')?.textContent?.trim() ?? null,
    };
  };
  const row = (label: string) => $$('.z-\\[9999\\] div.cursor-pointer').find((d) => d.querySelector('div.text-sm')?.textContent?.trim() === label) ?? null;
  const cast = ['player-q', 'player-r', 'player-s', 'player-t'].map(user);
  /** Past the matchers' 300 ms wait. */
  const MATCHED = 400;

  it('DatasetsPlayers: the second paste’s players stay listed and the matching is over, when the first paste answers late', async () => {
    const sources = sourcesOf(cast, { holdFirst: true });
    const roster = playersRoster();
    const dispose = under(sources.services, () => <DatasetsPlayers roster={roster} polygonFilter={filterOff()} />);
    const input = smart('Add player — search, or paste a thread / name list');
    input.focus();
    pasteText(input, 'player-q\nplayer-r');
    await settle(MATCHED);
    // the first question is out, its player list not back yet
    expect(sources.asked()).toBe(1);
    expect(listed()).toEqual({ rows: [], hint: 'Loading…' });
    pasteText(input, 'player-s\nplayer-t');
    await settle(MATCHED);
    const second = { rows: [['Add 2 matched players', 'player-s, player-t']], hint: null };
    expect(sources.asked()).toBe(2);
    expect(listed()).toEqual(second);
    sources.release();
    await settle();
    expect(listed()).toEqual(second);
    click(row('Add 2 matched players'));
    await settle();
    expect(roster.players.map((p) => p.data.name)).toEqual(['player-s', 'player-t']);
    dispose();
  });

  it('DatasetsTeams: the second paste’s team stays listed and the matching is over, when the first paste answers late', async () => {
    const sources = sourcesOf(cast, { holdFirst: true });
    const roster = teamsRoster();
    const dispose = under(sources.services, () => <DatasetsTeams roster={roster} polygonFilter={filterOff()} />);
    const input = smart('Add team — paste rows (two names each)');
    input.focus();
    pasteText(input, 'player-q\tplayer-r');
    await settle(MATCHED);
    expect(sources.asked()).toBe(1);
    expect(listed()).toEqual({ rows: [], hint: 'Matching names…' });
    pasteText(input, 'player-s\tplayer-t');
    await settle(MATCHED);
    const second = { rows: [['Add 1 team', 'player-s + player-t']], hint: null };
    expect(sources.asked()).toBe(2);
    expect(listed()).toEqual(second);
    sources.release();
    await settle();
    expect(listed()).toEqual(second);
    click(row('Add 1 team'));
    await settle();
    expect(roster.teams.map((t) => [t.playerA.name, t.playerB.name])).toEqual([['player-s', 'player-t']]);
    dispose();
  });
});

describe('DatasetsPlayers: two opens in one task', () => {
  it('ask for the players once: the second open comes before the first one’s loading mark shows', async () => {
    const made = createMockServices();
    let asked = 0;
    const services: Services = {
      ...made.services,
      sources: {
        ...made.services.sources,
        fetchPlayers: (force) => {
          asked++;
          return made.services.sources.fetchPlayers(force);
        },
      },
    };
    const dispose = under(services, () => <DatasetsPlayers roster={playersRoster()} polygonFilter={filterOff()} />);
    await settle();
    const input = $$('input').find((e) => e.getAttribute('placeholder') === 'Add player — search, or paste a thread / name list');
    input?.dispatchEvent(new FocusEvent('focus'));
    input?.dispatchEvent(new FocusEvent('focus'));
    await settle();
    expect(asked).toBe(1);
    // the list came, so a later open asks for nothing more
    input?.dispatchEvent(new FocusEvent('focus'));
    await settle();
    expect(asked).toBe(1);
    dispose();
  });
});
