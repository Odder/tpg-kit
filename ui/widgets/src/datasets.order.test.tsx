// The Datasets components in orders the equivalence cases don't play (there a case mounts once and
// every answer comes back in the turn it was asked):
// - TeamManagementModal opened more than once: its import card starts folded by whether there are
//   teams as the modal OPENS (Modal makes its content at each opening), and never folds itself while
//   it is open, also when its own import lands.
import type { ClosestGroup } from '@tpg-kit/geo';
import type { User } from '@tpg-kit/import';
import { type JSX, render } from '@solidjs/web';
import { setUiPlatform } from '@tpg-kit/ui';
import { createSignal, createStore, flush } from 'solid-js';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { $$, click, typeInto } from './equiv.test-utils';
import { type GroupsRoster, ServicesProvider, TeamManagementModal } from './index';
import { createMockServices } from './mock';
import { routed } from './router.test-utils';
import type { Services } from './services';

beforeAll(() => {
  // Card remembers a clicked header in the ui platform's storage.
  setUiPlatform({ storage: localStorage });
  vi.spyOn(console, 'log').mockImplementation(() => {});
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
/** Services whose user list is `list`, each player with one point. */
function sourcesOf(list: User[]): Services {
  const { services } = createMockServices();
  return {
    ...services,
    sources: { ...services.sources, fetchUserList: async () => list, fetchUserPoints: async (id) => [{ lat: 1, lng: 2, description: id }] },
  };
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
    const modal = page(roster, sourcesOf([user('player-q'), user('player-r')]));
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
