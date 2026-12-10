// The equivalence cases of the Datasets components. DatasetsPlayers (the roster card: its cards,
// the collection's smart input with the paste classification — a search across players, community
// CSVs and the CSV page's files, a Discord thread, a list of names matched to users — the recents,
// the polygon filter on and off, a picker inside a card), DatasetsTeams (team rows matched in pairs,
// the blank team, both pickers), TeamManagementModal (the sheet import with its preview and
// transpose, the groups and their members: renaming, enabling, removing, a member's data source,
// the inline add) and EntityCard. datasets.equivalence.test.tsx plays them; a case uses only props,
// DOM events and the Kit.
//
// The rosters: each case builds a recording fake of the store its component reads (closest's players
// or groups, analysis's teams): a Solid store with the store's own logic for the functions the
// component calls, persistence left out, every call the component makes logged, and the roster
// logged when the case ends. A call of a roster's setter (setPlayers, setTeams, setGroups) is logged
// with the list it left, so the recording says what the roster became, not that a function was
// passed. The components get it as their `roster` prop. The polygon filter is a page's state the
// same way (`polygonFilter`).
//
// The services: each case builds its own createMockServices() (the Kit's) with localStorage as its
// `storage`, as the shell passes it, and renders under the Kit's Provide, inside a router of its own
// on a memory history (`routed`: the pickers and the players' hint link to the tracker import).
// Before every case crypto.randomUUID is
// replaced by a counter (`id-1`, `id-2` …): the rosters' new ids reach storage keys and the log.
// Before any case each side's test file loads the country map (the pickers preload it) and freezes
// Date at CLOCK, the mock's epoch. Timers stay real: the name and team matchers wait 300 ms.
//
// All synthetic (D24): the mock's cast, datasets and CSVs; public landmarks for coordinates. No number
// shown through toLocaleString() reaches 1,000.
import { routed } from './router.test-utils';
import type { ClosestGroup, ClosestGroupMember, ClosestPlayer, PlayerData, Point, Team } from '@tpg-kit/geo';
import type { JSX } from '@solidjs/web';
import { createSignal, createStore, onCleanup, type StoreSetter } from 'solid-js';
import { $, $$, type Case, click, key, type Log, paste, typeInto } from './equiv.test-utils';
import type { createMockServices as CreateMockServices, MockDataset, MockPlayer, MockServicesControl, MockServicesOptions } from './mock';
import type { Services } from './services';

/** The components the cases play on (the Kit). */
// biome-ignore lint/suspicious/noExplicitAny: the components are taken as they are.
type C = (props: any) => JSX.Element;
export interface Kit {
  DatasetsPlayers: C;
  DatasetsTeams: C;
  EntityCard: C;
  TeamManagementModal: C;
  /** The palette function (@tpg-kit/base's): the fakes' colours. */
  getColor: (index: number) => string;
  createMockServices: typeof CreateMockServices;
  /** Puts the services where the side's components read them. */
  Provide: (props: { services: Services; children: JSX.Element }) => JSX.Element;
}

/** The mock's clock (MOCK_EPOCH, 2030-03-14T12:00:00Z): Date is frozen here while the cases run. */
export const CLOCK = Date.UTC(2030, 2, 14, 12, 0, 0);

/** The cast's ids (the allowlisted synthetic ones): the community CSVs are keyed by them. */
const OWNER_ID = '100000000000000001';
const HOST_ID = '100000000000000006';

// jsdom has no scrolling: the router scrolls to the top when a link is followed.
Object.defineProperty(window, 'scrollTo', { configurable: true, value: () => {} });

/** Replaces crypto.randomUUID by a counter from 1: the new ids are the same on every run. */
export function deterministicIds(): void {
  let n = 0;
  Object.defineProperty(globalThis.crypto, 'randomUUID', { configurable: true, writable: true, value: () => `id-${++n}` });
}

const settle = (ms = 30) => new Promise<void>((r) => setTimeout(r, ms));
/** Past the matchers' 300 ms wait. */
const MATCHED = 400;
const byText = (selector: string, text: string) => $$(selector).find((e) => e.textContent?.trim() === text) ?? null;
const focus = (e: Element | null) => (e as HTMLElement | null)?.focus();
const blur = (e: Element | null) => (e as HTMLElement | null)?.blur();
const dblclick = (e: Element | null) => {
  if (!e) throw new Error('no element to double-click');
  e.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
};
/** A field's value is a property, which the recording doesn't show: log it. */
const field = (label: string, get: () => Element | null) => ({
  name: `read ${label}`,
  act: (log: Log) => log(`${label} ${JSON.stringify((get() as HTMLInputElement | null)?.value ?? null)}`),
});

// ─── the collection's smart input (ui's SmartInput) ───
/** The smart input's field, by its placeholder: its own on a desktop, the overlay's on a phone. */
const smartField = (placeholder: string) => () => $$('input').find((e) => e.getAttribute('placeholder') === placeholder) ?? null;
/** A row of the smart input's dropdown (or overlay), by its label. */
const smartRow = (label: string) => $$('.z-\\[9999\\] div.cursor-pointer').find((d) => d.querySelector('div.text-sm')?.textContent?.trim() === label) ?? null;
/** Pastes text as a browser does: the paste event carries it whole, the field shows it without line breaks. */
const pasteText = (input: Element | null, text: string) => {
  paste(input, text);
  typeInto(input, text.replace(/[\r\n]/g, ''));
};

// ─── the data-source picker inside a card (DataSourcePicker) ───
const PICKER_PLACEHOLDER = 'Search players, community & files…';
const pickerFields = () => $$('input').filter((e) => e.getAttribute('placeholder') === PICKER_PLACEHOLDER);
/** A row of an open picker's list, by its label. */
const pickerRow = (name: string) => $$('.z-\\[9999\\] button').find((b) => b.querySelector('span.text-sm')?.textContent === name) ?? null;

type Control = MockServicesControl;
/** The keys the mock's own sources keep in its storage: the pickers' recents and a picker's kept upload. */
const sourceKeys = (stored: Record<string, string>) =>
  Object.fromEntries(Object.entries(stored).filter(([key]) => key === 'tpg_recent_datasets' || key.startsWith('tpg_csv_')));
/**
 * Fresh mock services for a case, with localStorage as their storage (as the shell's): the pickers'
 * selections go there. The mock's sources (the recents, a kept upload) keep theirs in the mock's own
 * storage, seeded with the case's seed; what they hold at the end is logged.
 */
function services(k: Kit, log: Log, options: MockServicesOptions = {}, setup?: (c: Control) => void, wrap?: (s: Services) => Services): Services {
  const seed: Record<string, string> = {};
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i) as string;
    seed[key] = localStorage.getItem(key) as string;
  }
  const made = k.createMockServices({ storage: sourceKeys(seed), ...options });
  setup?.(made.control);
  onCleanup(() => log(`the sources' storage ${JSON.stringify(sourceKeys(made.control.storage()))}`));
  const s = { ...made.services, storage: localStorage };
  return wrap ? wrap(s) : s;
}
/** The services with the user list and each player's points answering after `ms` (real time), so the loading states show. */
const slowUsers =
  (ms: number) =>
  (s: Services): Services => {
    const later = <T,>(f: () => Promise<T>) => new Promise<T>((r) => setTimeout(() => r(f()), ms));
    return {
      ...s,
      sources: {
        ...s.sources,
        fetchPlayers: (f?: boolean) => later(() => s.sources.fetchPlayers(f)),
        fetchUserList: (f?: boolean) => later(() => s.sources.fetchUserList(f)),
        fetchUserPoints: (id: string) => later(() => s.sources.fetchUserPoints(id)),
      },
    };
  };
/** The services with one source failing. */
const failing =
  (what: 'fetchUserList' | 'fetchUserPoints' | 'fetchPlayerData') =>
  (s: Services): Services => ({
    ...s,
    sources: { ...s.sources, [what]: async () => Promise.reject(new Error(`${what} failed`)) },
  });

// ─── places (public landmarks) ───
const EIFFEL = { lat: 48.8584, lng: 2.2945, description: 'Eiffel Tower' };
const COLOSSEUM = { lat: 41.8902, lng: 12.4922, description: 'Colosseum' };
const TOWER_BRIDGE = { lat: 51.5055, lng: -0.0754, description: 'Tower Bridge' };
const TOKYO_TOWER = { lat: 35.6586, lng: 139.7454, description: 'Tokyo Tower' };
const LIBERTY = { lat: 40.6892, lng: -74.0445, description: 'Statue of Liberty' };
const OPERA_HOUSE = { lat: -33.8568, lng: 151.2153, description: 'Sydney Opera House' };

const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
/** A call's arguments as the log shows them (a function as ƒ). */
const shown = (args: unknown[]) => args.map((a) => (typeof a === 'function' ? 'ƒ' : a === undefined ? 'undefined' : JSON.stringify(a))).join(', ');
const empty = (): PlayerData => ({ source: null, name: '', points: [] });

/** Wraps each function so a call the component makes is logged before it runs. */
// biome-ignore lint/suspicious/noExplicitAny: the fakes' functions, whatever their signatures.
function recorded<T extends Record<string, any>>(log: Log, fns: T): T {
  const out: Record<string, unknown> = {};
  for (const [name, fn] of Object.entries(fns))
    out[name] = (...args: unknown[]) => {
      log(`${name}(${shown(args)})`);
      return fn(...args);
    };
  return out as T;
}

/**
 * A roster's setter, each call logged with the list it left: the component's function runs on the
 * store's own draft, which has every write made so far, and what it leaves there, or returns in its
 * place, is what the log shows.
 */
const loggedSetter =
  <T,>(log: Log, name: string, set: StoreSetter<T[]>): StoreSetter<T[]> =>
  (change) =>
    set((draft) => {
      const replaced = change(draft);
      log(`${name}(${JSON.stringify(Array.isArray(replaced) ? replaced : draft)})`);
      return replaced;
    });

// ─── the closest store: players and groups ───

function closestRoster(k: Kit, log: Log, seed: { players?: ClosestPlayer[]; groups?: ClosestGroup[] } = {}) {
  const [players, setPlayers] = createStore<ClosestPlayer[]>(clone(seed.players ?? []));
  const [groups, setGroups] = createStore<ClosestGroup[]>(clone(seed.groups ?? []));

  // Each change is one draft write: what it adds or removes, and the colours by position after it
  // (a second write would read the list before the first one shows).
  const recolor = (list: { color: string }[]) =>
    list.forEach((item, index) => {
      const color = k.getColor(index);
      if (item.color !== color) item.color = color;
    });
  const drop = (list: { id: string }[], id: string) => {
    const i = list.findIndex((x) => x.id === id);
    if (i >= 0) list.splice(i, 1);
  };
  /** One draft write on a member of a group. */
  const onMember = (groupId: string, memberId: string, change: (m: ClosestGroupMember) => void) =>
    setGroups((gs) => {
      const m = gs.find((g) => g.id === groupId)?.members.find((x) => x.id === memberId);
      if (m) change(m);
    });
  const createPlayer = (): ClosestPlayer => ({
    id: crypto.randomUUID(),
    name: `Player ${players.length + 1}`,
    color: k.getColor(players.length),
    data: empty(),
  });
  const generatePlayerName = (data: PlayerData) => data.name.replace(/\.[^.]+$/, '').slice(0, 8) || '';

  const reassignGroupColors = () => setGroups(recolor);
  const createGroup = (name?: string): ClosestGroup => ({
    id: crypto.randomUUID(),
    name: name ?? `Team ${groups.length + 1}`,
    color: k.getColor(groups.length),
    members: [],
  });
  const createGroupMember = (name = ''): ClosestGroupMember => ({ id: crypto.randomUUID(), name, enabled: true, data: empty() });

  onCleanup(() => {
    if (players.length) log(`players ${JSON.stringify(players)}`);
    if (groups.length) log(`groups ${JSON.stringify(groups)}`);
  });

  return {
    players,
    groups,
    setPlayers: loggedSetter(log, 'setPlayers', setPlayers),
    setGroups: loggedSetter(log, 'setGroups', setGroups),
    ...recorded(log, {
      addPlayer: (player?: ClosestPlayer) => {
        const p = player || createPlayer();
        setPlayers((ps) => {
          ps.push(p);
          recolor(ps);
        });
        return p;
      },
      removePlayer: (id: string) => {
        setPlayers((ps) => {
          drop(ps, id);
          recolor(ps);
        });
      },
      updatePlayer: (playerId: string, data: Partial<PlayerData>) => {
        setPlayers((ps) => {
          const player = ps.find((p) => p.id === playerId);
          if (!player) return;
          Object.assign(player.data, data);
          const name = generatePlayerName(player.data);
          if (name) player.name = name;
        });
      },
      savePlayersToStorage: () => {},
      addGroup: (group?: ClosestGroup) => {
        const g = group ?? createGroup();
        setGroups((gs) => {
          gs.push(g);
          recolor(gs);
        });
        return g;
      },
      removeGroup: (id: string) => {
        setGroups((gs) => {
          drop(gs, id);
          recolor(gs);
        });
      },
      renameGroup: (id: string, name: string) =>
        setGroups((gs) => {
          const g = gs.find((x) => x.id === id);
          if (g) g.name = name;
        }),
      addMemberToGroup: (groupId: string, member?: ClosestGroupMember) => {
        const m = member ?? createGroupMember();
        setGroups((gs) => {
          gs.find((g) => g.id === groupId)?.members.push(m);
        });
        return m;
      },
      removeMemberFromGroup: (groupId: string, memberId: string) =>
        setGroups((gs) => {
          const g = gs.find((x) => x.id === groupId);
          if (g) drop(g.members, memberId);
        }),
      toggleMemberEnabled: (groupId: string, memberId: string) =>
        onMember(groupId, memberId, (m) => {
          m.enabled = !m.enabled;
        }),
      renameMember: (groupId: string, memberId: string, name: string) =>
        onMember(groupId, memberId, (m) => {
          m.name = name;
        }),
      updateMemberData: (groupId: string, memberId: string, data: Partial<PlayerData>) =>
        onMember(groupId, memberId, (m) => {
          Object.assign(m.data, data);
        }),
      reassignGroupColors,
      saveGroupsToStorage: () => {},
    }),
  };
}

// ─── the analysis store: teams ───

function teamsRoster(k: Kit, log: Log, seed: Team[] = []) {
  const [teams, setTeams] = createStore<Team[]>(clone(seed));
  // As the closest roster's: one draft write a change, the colours by position after it.
  const recolor = (list: Team[]) =>
    list.forEach((team, index) => {
      const color = k.getColor(index);
      if (team.color !== color) team.color = color;
    });
  const createTeam = (): Team => ({
    id: crypto.randomUUID(),
    name: `Team ${teams.length + 1}`,
    color: k.getColor(teams.length),
    playerA: empty(),
    playerB: empty(),
  });
  const generateTeamName = (a: PlayerData, b: PlayerData) => {
    const nameA = a.name.replace(/\.[^.]+$/, '').slice(0, 4);
    const nameB = b.name.replace(/\.[^.]+$/, '').slice(0, 4);
    if (nameA && nameB) return `${nameA}-${nameB}`;
    return nameA || nameB || '';
  };
  onCleanup(() => {
    if (teams.length) log(`teams ${JSON.stringify(teams)}`);
  });
  return {
    teams,
    setTeams: loggedSetter(log, 'setTeams', setTeams),
    ...recorded(log, {
      addTeam: (team?: Team) => {
        const t = team || createTeam();
        setTeams((ts) => {
          ts.push(t);
          recolor(ts);
        });
        return t;
      },
      removeTeam: (id: string) => {
        setTeams((ts) => {
          const i = ts.findIndex((t) => t.id === id);
          if (i >= 0) ts.splice(i, 1);
          recolor(ts);
        });
      },
      updateTeamPlayer: (teamId: string, player: 'A' | 'B', data: Partial<PlayerData>) => {
        setTeams((ts) => {
          const team = ts.find((t) => t.id === teamId);
          if (!team) return;
          Object.assign(player === 'A' ? team.playerA : team.playerB, data);
          const name = generateTeamName(team.playerA, team.playerB);
          if (name) team.name = name;
        });
      },
      saveTeamsToStorage: () => {},
    }),
  };
}

// ─── the polygon filter: a page's state, every call logged ───

type Mode = 'inside' | 'outside';
/** Squares (1° a side) around public landmarks, as a GeoJSON or KML file gives them. */
const SQUARE_CENTRES = [EIFFEL, COLOSSEUM, TOKYO_TOWER, TOWER_BRIDGE];
function polygons(n: number) {
  return {
    type: 'FeatureCollection' as const,
    features: Array.from({ length: n }, (_, i) => {
      const c = SQUARE_CENTRES[i % SQUARE_CENTRES.length];
      const ring = [
        [-1, -1],
        [1, -1],
        [1, 1],
        [-1, 1],
        [-1, -1],
      ].map(([dx, dy]) => [c.lng + dx * 0.5, c.lat + dy * 0.5]);
      return { type: 'Feature' as const, properties: { name: `Area ${i + 1}` }, geometry: { type: 'Polygon' as const, coordinates: [ring] } };
    }),
  };
}
/** The page's polygon filter, off or with `polygons` squares loaded and active. */
function polygonFilter(log: Log, o: { polygons?: number; mode?: Mode } = {}) {
  const on = o.polygons !== undefined;
  const [data, setData] = createSignal<ReturnType<typeof polygons> | null>(on ? polygons(o.polygons as number) : null);
  const [fileName, setFileName] = createSignal<string | null>(on ? 'areas.geojson' : null);
  const [visible, setVisible] = createSignal(on);
  const [active, setActive] = createSignal(on);
  const [mode, setMode] = createSignal<Mode>(o.mode ?? 'inside');
  const inside = (p: Point) =>
    SQUARE_CENTRES.slice(0, data()?.features.length ?? 0).some((c) => Math.abs(p.lat - c.lat) <= 0.5 && Math.abs(p.lng - c.lng) <= 0.5);
  return {
    polygonFilterData: data,
    polygonFilterFileName: fileName,
    polygonFilterVisible: visible,
    setPolygonFilterVisible: (v: boolean) => {
      log(`setPolygonFilterVisible ${v}`);
      setVisible(v);
    },
    polygonFilterLoading: () => false,
    polygonFilterActive: active,
    polygonFilterMode: mode,
    setPolygonFilterMode: (m: Mode) => {
      log(`setPolygonFilterMode ${m}`);
      setMode(m);
    },
    promptPolygonFilterUpload: () => log('promptPolygonFilterUpload'),
    clearPolygonFilter: () => {
      log('clearPolygonFilter');
      setData(null);
      setFileName(null);
      setVisible(false);
      setActive(false);
    },
    loadPolygonFilterFromMyMaps: async (url: string) => log(`loadPolygonFilterFromMyMaps ${url}`),
    // As the store's: the points kept, inside or outside the polygons.
    applyPolygonFilter: (points: Point[]) => (active() && data() ? points.filter((p) => inside(p) === (mode() === 'inside')) : points),
  };
}

// ─── rosters to start from ───

const player = (id: string, name: string, color: string, data: PlayerData): ClosestPlayer => ({ id, name, color, data });
function threePlayers(k: Kit): ClosestPlayer[] {
  return [
    player('player-1', 'player-a', k.getColor(0), {
      source: 'user',
      name: 'player-a',
      discordId: 'tracker:player-a',
      points: [EIFFEL, COLOSSEUM, TOKYO_TOWER],
    }),
    player('player-2', 'Harbours', k.getColor(1), { source: 'csv', name: 'Harbours', points: [OPERA_HOUSE, LIBERTY] }),
    player('player-3', 'Player 3', k.getColor(2), empty()),
  ];
}
function twoTeams(k: Kit): Team[] {
  return [
    {
      id: 'team-1',
      name: 'play-play',
      color: k.getColor(0),
      playerA: { source: 'user', name: 'player-a', discordId: 'tracker:player-a', points: [EIFFEL, COLOSSEUM] },
      playerB: { source: 'csv', name: 'Harbours', points: [OPERA_HOUSE, LIBERTY, TOKYO_TOWER] },
    },
    {
      id: 'team-2',
      name: 'Team 2',
      color: k.getColor(1),
      playerA: empty(),
      playerB: { source: 'user', name: 'player-c', discordId: 'tracker:player-c', points: [TOKYO_TOWER] },
    },
  ];
}
const member = (id: string, name: string, data: PlayerData, enabled = true): ClosestGroupMember => ({ id, name, enabled, data });
function twoGroups(k: Kit): ClosestGroup[] {
  return [
    {
      id: 'group-1',
      name: 'Team 1',
      color: k.getColor(0),
      members: [
        // the user-sourced member: the label case (MemberRow)
        member('member-1', 'player-a', { source: 'user', name: 'player-a', discordId: 'tracker:player-a', points: [EIFFEL, COLOSSEUM] }),
        member('member-2', 'Harbours', { source: 'csv', name: 'Harbours', points: [OPERA_HOUSE] }, false),
        member('member-3', 'Player F', { source: 'community', name: 'Player F', communityId: HOST_ID, points: [LIBERTY] }),
      ],
    },
    { id: 'group-2', name: 'Team 2', color: k.getColor(1), members: [member('member-4', '', empty())] },
  ];
}

// ─── pasted text ───

/** A Discord thread: three messages with a photo and a coordinate (one player twice), one without a photo. */
const THREAD = [
  'player-a — Today at 2:47 PM',
  '48.8584, 2.2945',
  'Image',
  'player-b — Today at 2:48 PM',
  '41.8902, 12.4922',
  'Image',
  'player-c — Today at 2:49 PM',
  'no photo yet: 35.6586, 139.7454',
  'player-a — Today at 2:50 PM',
  '51.5055, -0.0754',
  'Image',
].join('\n');
/** A thread with five players (the preview shows four). */
const LONG_THREAD = ['player-a', 'player-b', 'player-c', 'player-d', 'Player F']
  .map((name, i) => `${name} — Today at 3:0${i} PM\n${(40 + i).toFixed(4)}, ${(2 + i).toFixed(4)}\nImage`)
  .join('\n');

export function cases(k: Kit): Case[] {
  const out: Case[] = [];
  const add = (c: Case) => out.push({ ...c, before: deterministicIds });
  /** A case over fresh mock services, inside a router. */
  const withServices =
    (view: (log: Log) => JSX.Element, options: MockServicesOptions = {}, setup?: (c: Control) => void, wrap?: (s: Services) => Services) =>
    (log: Log) => {
      const s = services(k, log, options, setup, wrap);
      return routed(() => <k.Provide services={s}>{view(log)}</k.Provide>);
    };

  // ─── DatasetsPlayers ───

  interface PlayersOptions {
    storageKey?: string;
    players?: (k: Kit) => ClosestPlayer[];
    polygons?: number;
    mode?: Mode;
  }
  const playersCard = (o: PlayersOptions = {}, options: MockServicesOptions = {}, setup?: (c: Control) => void, wrap?: (s: Services) => Services) =>
    withServices(
      (log) => {
        // built once, as a page's store is: a call in a prop would be a getter, a new fake per read
        const roster = closestRoster(k, log, { players: o.players?.(k) });
        const filter = polygonFilter(log, o);
        return <k.DatasetsPlayers storageKey={o.storageKey} roster={roster} polygonFilter={filter} />;
      },
      options,
      setup,
      wrap,
    );
  const pField = smartField('Add player — search, or paste a thread / name list');
  const pOpen = { name: 'focus the field', act: () => focus(pField()) };
  /** Back into the field after a row ran: a person clicks it again (the focus left with the press). */
  const refocus = (get: () => Element | null) => ({
    name: 'back into the field',
    act: () => {
      blur(get());
      focus(get());
    },
  });
  const pType = (q: string) => ({ name: `type ${JSON.stringify(q)}`, act: () => typeInto(pField(), q) });
  const pPaste = (name: string, text: string) => ({ name: `paste ${name}`, act: () => pasteText(pField(), text) });
  const pRow = (label: string) => ({ name: `the row ${JSON.stringify(label)}`, act: () => click(smartRow(label)) });
  const wait = (ms: number) => ({ name: `wait ${ms} ms`, act: () => settle(ms) });
  /** A card's header (EntityCard), by its name. */
  const cardHeader = (name: string) => $$('div.cursor-pointer').find((d) => d.querySelector('span.flex-1')?.textContent?.trim() === name) ?? null;
  const toggleCard = (name: string) => ({ name: `toggle the card ${JSON.stringify(name)}`, act: () => click(cardHeader(name)) });
  const removeCard = (name: string) => ({ name: `remove ${JSON.stringify(name)}`, act: () => click(cardHeader(name)?.querySelector('button') ?? null) });

  // the roster states
  add({ id: 'DatasetsPlayers: empty, closed', view: playersCard() });
  add({
    id: 'DatasetsPlayers: three players, the counts and the cards',
    view: playersCard({ players: threePlayers }),
    steps: [toggleCard('player-a'), toggleCard('Harbours'), toggleCard('player-a')],
  });
  add({
    id: 'DatasetsPlayers: one player, its own storage key; the card collapses and remembers it',
    view: playersCard({ storageKey: 'closest', players: (kk) => threePlayers(kk).slice(0, 1) }),
    steps: [
      { name: 'the card', act: () => click($('h3')?.closest('div.cursor-pointer') ?? null) },
      { name: 'the card again', act: () => click($('h3')?.closest('div.cursor-pointer') ?? null) },
    ],
  });
  add({ id: 'DatasetsPlayers: a collapsed card, remembered', seed: { tpg_collapse_datasets_players: 'true' }, view: playersCard({ players: threePlayers }) });
  add({
    id: 'DatasetsPlayers: removing players reassigns their colours',
    view: playersCard({ players: threePlayers }),
    steps: [removeCard('player-a'), removeCard('Player 3'), removeCard('Harbours')],
  });

  // the polygon filter on and off
  add({ id: 'DatasetsPlayers polygon filter: inside two squares, the header counts what is kept', view: playersCard({ players: threePlayers, polygons: 2 }) });
  add({
    id: 'DatasetsPlayers polygon filter: outside, then cleared',
    view: playersCard({ players: threePlayers, polygons: 3, mode: 'outside' }),
    steps: [
      { name: 'open the row', act: () => click($$('div.rounded-lg > button').at(-1) ?? null) },
      { name: 'keep inside', act: () => click(byText('button', 'Keep inside')) },
      { name: 'clear', act: () => click(byText('button', 'Clear')) },
    ],
  });
  add({ id: 'DatasetsPlayers polygon filter: on, but no points yet', view: playersCard({ polygons: 1 }) });

  // browsing: the recents and the blank player
  add({
    id: 'DatasetsPlayers browse: nothing yet, then the blank player',
    view: playersCard(),
    steps: [pOpen, pRow('Add a blank player'), refocus(pField), pRow('Add a blank player')],
  });
  add({
    id: 'DatasetsPlayers browse: the recents, a gone file dropped, an old file id followed; a recent player loads',
    seed: {
      tpg_recent_datasets: JSON.stringify([
        { kind: 'file', id: 'legacy-7', name: 'Old landmarks', ts: CLOCK - 1000 },
        { kind: 'player', id: 'tracker:player-c', name: 'player-c', ts: CLOCK - 2000 },
        { kind: 'community', id: HOST_ID, name: 'Player F', ts: CLOCK - 3000 },
        { kind: 'file', id: 'dataset-gone', name: 'Gone', ts: CLOCK - 4000 },
      ]),
    },
    view: playersCard({}, { legacyIds: { 'legacy-7': 'dataset-1' } }),
    steps: [pOpen, pRow('player-c'), wait(30)],
  });
  {
    const recents = {
      tpg_recent_datasets: JSON.stringify([
        { kind: 'community', id: OWNER_ID, name: 'Player A', ts: CLOCK - 1000 },
        { kind: 'file', id: 'legacy-7', name: 'Old landmarks', ts: CLOCK - 2000 },
        { kind: 'file', id: 'dataset-gone', name: 'Gone', ts: CLOCK - 3000 },
      ]),
    };
    add({ id: 'DatasetsPlayers browse: a recent community CSV loads', seed: recents, view: playersCard(), steps: [pOpen, pRow('Player A'), wait(30)] });
    add({
      id: 'DatasetsPlayers browse: a recent file by its old id loads',
      seed: recents,
      view: playersCard({}, { legacyIds: { 'legacy-7': 'dataset-1' } }),
      steps: [pOpen, pRow('Old landmarks'), wait(30)],
    });
  }

  // searching: players, community and files, ranked
  add({
    id: 'DatasetsPlayers search: players and community, ranked; a player is added and loads',
    view: playersCard(),
    steps: [pOpen, pType('player'), pRow('player-b'), wait(30)],
  });
  add({
    id: 'DatasetsPlayers search: a file fits best; it is added with its points',
    view: playersCard({ players: threePlayers }),
    steps: [pOpen, pType('harb'), pRow('Harbours'), wait(30)],
  });
  add({ id: 'DatasetsPlayers search: a community CSV, added and loaded', view: playersCard(), steps: [pOpen, pType('Player F'), pRow('Player F'), wait(30)] });
  add({ id: 'DatasetsPlayers search: signed in, the list-only CSV too', view: playersCard({}, { signedInAs: 'host' }), steps: [pOpen, pType('player-b')] });
  add({ id: 'DatasetsPlayers search: no matches', view: playersCard(), steps: [pOpen, pType('zzzz'), pType('  ')] });
  // one line holding a message header, a photo and a coordinate parses as a message: only a paste of
  // several lines is read as a thread
  add({
    id: 'DatasetsPlayers search: one line shaped like a thread message is a search',
    view: playersCard(),
    steps: [pOpen, pType('player-a — Today at 2:47 PM Image 48.8584, 2.2945')],
  });
  add({
    id: 'DatasetsPlayers search: nothing imported, the hint links to the import',
    view: playersCard({}, { trackerImportedAt: null, datasets: [] }, (c) => c.mock.control.reset('empty')),
    steps: [pOpen, pType('zzzz'), { name: 'the link', act: () => click(byText('a', 'tracker import')) }],
  });
  add({
    id: 'DatasetsPlayers search: nothing imported, but files and community match',
    view: playersCard({}, { trackerImportedAt: null }),
    steps: [pOpen, pType('player')],
  });
  add({
    id: 'DatasetsPlayers search: the keyboard runs the highlighted row',
    view: playersCard(),
    steps: [
      pOpen,
      pType('player-d'),
      { name: 'ArrowDown', act: () => void key(pField(), 'ArrowDown') },
      { name: 'Enter', act: () => void key(pField(), 'Enter') },
      wait(30),
    ],
  });
  add({
    id: 'DatasetsPlayers search: the player list is slow (Loading…)',
    view: playersCard({}, {}, undefined, slowUsers(120)),
    steps: [pOpen, pType('player'), wait(250)],
  });
  add({
    id: 'DatasetsPlayers search: a player whose points fail to load stays empty',
    view: playersCard({}, {}, undefined, failing('fetchPlayerData')),
    steps: [pOpen, pType('player-a'), pRow('player-a'), wait(30)],
  });
  add({
    id: 'DatasetsPlayers search: a community CSV that fails stays empty',
    view: playersCard({}, {}, (c) => c.mock.control.fail('GET /csvs/:id', { status: 500 }, { times: 1 })),
    steps: [pOpen, pType('Player A'), pRow('Player A'), wait(30)],
  });

  // pasting: a Discord thread
  add({
    id: 'DatasetsPlayers paste: a Discord thread, added',
    view: playersCard(),
    steps: [pOpen, pPaste('a thread', THREAD), pRow('Add 2 players from thread')],
  });
  add({
    id: 'DatasetsPlayers paste: a Discord thread over a roster, replacing it',
    view: playersCard({ players: threePlayers }),
    steps: [pOpen, pPaste('a thread', THREAD), pRow('Replace roster with the 2 players')],
  });
  add({
    id: 'DatasetsPlayers paste: a Discord thread over a roster, appended',
    view: playersCard({ players: threePlayers }),
    steps: [pOpen, pPaste('a long thread', LONG_THREAD), pRow('Add 5 players from thread')],
  });

  // pasting: a list of names, matched to users
  add({
    id: 'DatasetsPlayers paste: names, one unmatched; while matching, then added',
    view: playersCard(),
    steps: [pOpen, pPaste('names', 'player-a\nplayer-c\nzzqx'), wait(MATCHED), pRow('Add 2 matched players'), wait(30)],
  });
  add({
    id: 'DatasetsPlayers paste: five names all matched (an alias too), over a roster, replacing it',
    view: playersCard({ players: threePlayers }),
    steps: [pOpen, pPaste('names', 'player-a\nplayer-b\nplayer-c\nplayer-d\nplayer-a-alt'), wait(MATCHED), pRow('Replace roster with the 5 players'), wait(30)],
  });
  add({
    id: 'DatasetsPlayers paste: names over a roster, appended',
    view: playersCard({ players: threePlayers }),
    steps: [pOpen, pPaste('names', 'player-b\nplayer-d'), wait(MATCHED), pRow('Add 2 matched players'), wait(30)],
  });
  add({ id: 'DatasetsPlayers paste: no name matches', view: playersCard(), steps: [pOpen, pPaste('names', 'zzqx\nqqzx'), wait(MATCHED)] });
  add({
    id: 'DatasetsPlayers paste: names, the user list fails',
    view: playersCard({}, {}, undefined, failing('fetchUserList')),
    steps: [pOpen, pPaste('names', 'player-a\nplayer-b'), wait(MATCHED)],
  });
  add({
    id: 'DatasetsPlayers paste: names, players whose points fail are left out',
    view: playersCard({}, {}, undefined, failing('fetchUserPoints')),
    steps: [pOpen, pPaste('names', 'player-a\nplayer-b'), wait(MATCHED), pRow('Add 2 matched players'), wait(30)],
  });
  add({
    id: 'DatasetsPlayers paste: names replaced by a search before the match',
    view: playersCard(),
    steps: [pOpen, pPaste('names', 'player-a\nplayer-b'), pType('harb'), wait(MATCHED)],
  });

  // a picker inside a card: the player's dataset
  add({
    id: 'DatasetsPlayers card: a blank player picks a dataset in its card',
    view: playersCard({ storageKey: 'p' }),
    steps: [
      pOpen,
      pRow('Add a blank player'),
      { name: 'the picker', act: () => focus(pickerFields()[0] ?? null) },
      { name: 'Harbours', act: () => click(pickerRow('Harbours')) },
      wait(30),
    ],
  });
  add({
    id: 'DatasetsPlayers card: a player’s remembered selection loads into it',
    seed: { 'tpg_selection_datasets_player_player-3': JSON.stringify({ mode: 'user', discordId: 'tracker:player-d', userName: 'player-d' }) },
    view: playersCard({ players: threePlayers }),
    steps: [wait(30)],
  });

  // phones
  add({
    id: 'DatasetsPlayers phone: the overlay, a search, a row',
    viewport: 'phone',
    view: playersCard({ players: threePlayers }),
    steps: [
      { name: 'tap', act: () => click($$('div[role="button"]').at(-1) ?? null) },
      { name: 'type', act: () => typeInto(pField(), 'player-c') },
      pRow('player-c'),
      wait(30),
    ],
  });

  // ─── DatasetsTeams ───

  interface TeamsOptions {
    storageKey?: string;
    teams?: (k: Kit) => Team[];
    polygons?: number;
  }
  const teamsCard = (o: TeamsOptions = {}, options: MockServicesOptions = {}, setup?: (c: Control) => void, wrap?: (s: Services) => Services) =>
    withServices(
      (log) => {
        const roster = teamsRoster(k, log, o.teams?.(k));
        const filter = polygonFilter(log, o);
        return <k.DatasetsTeams storageKey={o.storageKey} roster={roster} polygonFilter={filter} />;
      },
      options,
      setup,
      wrap,
    );
  const tField = smartField('Add team — paste rows (two names each)');
  const tOpen = { name: 'focus the field', act: () => focus(tField()) };
  const tPaste = (name: string, text: string) => ({ name: `paste ${name}`, act: () => pasteText(tField(), text) });

  add({ id: 'DatasetsTeams: empty, closed', view: teamsCard() });
  add({
    id: 'DatasetsTeams: two teams, the counts and the cards',
    view: teamsCard({ teams: twoTeams }),
    steps: [toggleCard('play-play'), toggleCard('Team 2'), toggleCard('play-play')],
  });
  add({
    id: 'DatasetsTeams: one team, its own storage key; removing it',
    view: teamsCard({ storageKey: 'midpoint', teams: (kk) => twoTeams(kk).slice(0, 1) }),
    steps: [removeCard('play-play')],
  });
  add({ id: 'DatasetsTeams: removing a team reassigns the colours', view: teamsCard({ teams: twoTeams }), steps: [removeCard('play-play')] });
  add({
    id: 'DatasetsTeams: a collapsed card, remembered; opened and folded again',
    seed: { tpg_collapse_datasets_teams: 'true' },
    view: teamsCard({ teams: twoTeams }),
    steps: [
      { name: 'the card', act: () => click($('h3')?.closest('div.cursor-pointer') ?? null) },
      { name: 'the card again', act: () => click($('h3')?.closest('div.cursor-pointer') ?? null) },
    ],
  });
  add({ id: 'DatasetsTeams polygon filter: on, its row (no counts)', view: teamsCard({ teams: twoTeams, polygons: 2 }) });
  add({
    id: 'DatasetsTeams browse: the blank team, twice',
    view: teamsCard(),
    steps: [tOpen, pRow('Add a blank team'), refocus(tField), pRow('Add a blank team')],
  });
  add({
    id: 'DatasetsTeams paste: two rows matched; while matching, then added',
    view: teamsCard(),
    steps: [tOpen, tPaste('rows', 'player-a\tplayer-b\nplayer-c\tplayer-d'), wait(MATCHED), pRow('Add 2 teams'), wait(30)],
  });
  add({
    id: 'DatasetsTeams paste: over teams, replacing them',
    view: teamsCard({ teams: twoTeams }),
    steps: [tOpen, tPaste('rows', 'player-a\tplayer-b\nplayer-c\tplayer-d'), wait(MATCHED), pRow('Replace all with the 2 teams'), wait(30)],
  });
  add({
    id: 'DatasetsTeams paste: over teams, appended',
    view: teamsCard({ teams: twoTeams }),
    steps: [tOpen, tPaste('a row', 'player-b\tplayer-d'), wait(MATCHED), pRow('Add 1 team'), wait(30)],
  });
  add({
    id: 'DatasetsTeams paste: four rows, one unmatched',
    view: teamsCard(),
    steps: [tOpen, tPaste('rows', 'player-a\tplayer-b\nplayer-c\tplayer-d\nplayer-b\tzzqx\nplayer-d\tplayer-a'), wait(MATCHED), pRow('Add 3 teams'), wait(30)],
  });
  add({
    id: 'DatasetsTeams paste: four rows, all matched',
    view: teamsCard(),
    steps: [tOpen, tPaste('rows', 'player-a\tplayer-b\nplayer-c\tplayer-d\nplayer-b\tplayer-c\nplayer-d\tplayer-a'), wait(MATCHED)],
  });
  add({
    id: 'DatasetsTeams paste: no rows matched, then one name per line',
    view: teamsCard(),
    steps: [tOpen, tPaste('rows', 'zzqx\tqqzx'), wait(MATCHED), tPaste('names', 'player-a\nplayer-b'), wait(MATCHED)],
  });
  add({
    id: 'DatasetsTeams paste: the user list fails',
    view: teamsCard({}, {}, undefined, failing('fetchUserList')),
    steps: [tOpen, tPaste('rows', 'player-a\tplayer-b'), wait(MATCHED)],
  });
  add({
    id: 'DatasetsTeams paste: a team whose points fail is left out',
    view: teamsCard({}, {}, undefined, failing('fetchUserPoints')),
    steps: [tOpen, tPaste('rows', 'player-a\tplayer-b'), wait(MATCHED), pRow('Add 1 team'), wait(30)],
  });
  add({
    id: 'DatasetsTeams card: a blank team picks both datasets',
    view: teamsCard({ storageKey: 't' }),
    steps: [
      tOpen,
      pRow('Add a blank team'),
      { name: 'player A’s picker', act: () => focus(pickerFields()[0] ?? null) },
      { name: 'player-b', act: () => click(pickerRow('player-b')) },
      wait(30),
      { name: 'player B’s picker', act: () => focus(pickerFields()[0] ?? null) },
      { name: 'Harbours', act: () => click(pickerRow('Harbours')) },
      wait(30),
    ],
  });
  add({
    id: 'DatasetsTeams phone: the overlay and the blank team',
    viewport: 'phone',
    view: teamsCard({ teams: twoTeams }),
    steps: [{ name: 'tap', act: () => click($$('div[role="button"]').at(-1) ?? null) }, pRow('Add a blank team')],
  });

  // ─── TeamManagementModal ───

  interface ModalOptions {
    groups?: (k: Kit) => ClosestGroup[];
    open?: boolean;
  }
  const modal = (o: ModalOptions = {}, options: MockServicesOptions = {}, setup?: (c: Control) => void, wrap?: (s: Services) => Services) =>
    withServices(
      (log) => {
        const [isOpen, setIsOpen] = createSignal(o.open ?? true);
        const roster = closestRoster(k, log, { groups: o.groups?.(k) });
        return (
          <k.TeamManagementModal
            isOpen={isOpen()}
            onClose={() => {
              log('onClose');
              setIsOpen(false);
            }}
            roster={roster}
          />
        );
      },
      options,
      setup,
      wrap,
    );
  const sheet = () => $('textarea');
  const typeSheet = (name: string, text: string) => ({
    name: `the sheet: ${name}`,
    act: () =>
      settle()
        .then(() => typeInto(sheet(), text))
        .then(() => settle()),
  });
  const button = (text: string) => byText('button', text);
  /** A group's row (GroupRow), by its name. */
  const groupRow = (name: string) => $$('div.border-l-4').find((d) => d.querySelector('span.flex-1, input')?.textContent?.trim() === name) ?? null;
  const groupName = (name: string) => groupRow(name)?.querySelector('span.flex-1') ?? null;
  /** A member's row (MemberRow), by its name. */
  const memberRow = (name: string) => $$('div.rounded.overflow-hidden').find((d) => d.querySelector('span.flex-1')?.textContent?.trim() === name) ?? null;
  const memberButton = (name: string, title: string) => memberRow(name)?.querySelector(`button[title="${title}"]`) ?? null;
  /** The open rename field: a team's (in its header) or a member's. */
  const groupRename = () => $('div.border-l-4 input[type="text"]:not([placeholder])');
  const memberRename = () => $$('div.rounded.overflow-hidden input[type="text"]:not([placeholder])')[0] ?? null;
  /** Leaves a field as a person does: it had the focus. */
  const leave = (e: Element | null) => {
    focus(e);
    blur(e);
  };
  const addField = (group: string) => groupRow(group)?.querySelector('input[placeholder="Add member by username..."]') ?? null;

  add({ id: 'TeamManagementModal: closed', view: modal({ open: false }) });
  add({
    id: 'TeamManagementModal: no teams yet, the import open; closed by its ×',
    view: modal(),
    steps: [{ name: 'close', act: () => click($('[role="dialog"] h2 + button')) }],
  });
  add({ id: 'TeamManagementModal: closed by Escape', view: modal(), steps: [{ name: 'Escape', act: () => void key(document.body, 'Escape') }] });
  add({
    id: 'TeamManagementModal: closed by the backdrop',
    view: modal({ groups: twoGroups }),
    steps: [{ name: 'the backdrop', act: () => click($('div.bg-black\\/60')) }],
  });
  add({
    id: 'TeamManagementModal: two teams, the import folded; opening it',
    view: modal({ groups: twoGroups }),
    steps: [{ name: 'open the import', act: () => click(byText('h3', 'Import from Excel')?.closest('div.cursor-pointer') ?? null) }],
  });

  // the sheet import
  add({
    id: 'TeamManagementModal import: rows are teams, the preview, then imported',
    view: modal(),
    steps: [
      typeSheet('two rows', 'player-a\tPLAYER-C\nplayer-b\tzzqx\tplayer-a-alt'),
      field('the sheet', sheet),
      { name: 'import', act: () => click(button('Import 2 Teams (replaces current)')) },
      wait(30),
      field('the sheet', sheet),
    ],
  });
  add({
    id: 'TeamManagementModal import: columns are teams, over two teams',
    view: modal({ groups: twoGroups }),
    steps: [
      { name: 'open the import', act: () => click(byText('h3', 'Import from Excel')?.closest('div.cursor-pointer') ?? null) },
      typeSheet('two columns', 'player-a\tplayer-b\nplayer-c\tplayer-d\nplayer-d'),
      { name: 'transpose', act: () => click($('button[title="Toggle whether teams are columns or rows"]')) },
      wait(30),
      { name: 'import', act: () => click(button('Import 2 Teams (replaces current)')) },
      wait(30),
    ],
  });
  add({
    id: 'TeamManagementModal import: nothing matched, the button stays off; the sheet cleared',
    view: modal(),
    steps: [
      typeSheet('one row', 'zzqx\tqqzx'),
      { name: 'import', act: () => click(byText('button', 'Import 1 Teams (replaces current)')) },
      typeSheet('empty', '  '),
      { name: 'transpose back and forth', act: () => click($('button[title="Toggle whether teams are columns or rows"]')) },
      wait(30),
    ],
  });
  add({
    id: 'TeamManagementModal import: the user list fails',
    view: modal({}, {}, undefined, failing('fetchUserList')),
    steps: [typeSheet('a row', 'player-a\tplayer-b')],
  });
  add({
    id: 'TeamManagementModal import: slow matching, then a slow import',
    view: modal({}, {}, undefined, slowUsers(120)),
    steps: [
      { name: 'the sheet', act: () => typeInto(sheet(), 'player-a\tplayer-b') },
      wait(250),
      { name: 'import', act: () => click(button('Import 1 Teams (replaces current)')) },
      { name: 'import again while loading', act: () => click(button('Loading player data...')) },
      wait(250),
    ],
  });
  add({
    id: 'TeamManagementModal import: a member whose points fail keeps none',
    view: modal({}, {}, undefined, failing('fetchUserPoints')),
    steps: [typeSheet('a row', 'player-a\tplayer-b'), { name: 'import', act: () => click(button('Import 1 Teams (replaces current)')) }, wait(30)],
  });

  // the teams: collapse, rename, remove, add
  add({
    id: 'TeamManagementModal teams: collapse, rename (Enter, leaving the field, a blank name), remove, add',
    view: modal({ groups: twoGroups }),
    steps: [
      { name: 'collapse Team 1', act: () => click(groupRow('Team 1')?.querySelector('button[title="Collapse"]') ?? null) },
      { name: 'expand it', act: () => click(groupRow('Team 1')?.querySelector('button[title="Expand"]') ?? null) },
      { name: 'double-click Team 2', act: () => dblclick(groupName('Team 2')) },
      { name: 'type a name', act: () => typeInto(groupRename(), '  Second  ') },
      { name: 'Enter', act: () => void key(groupRename(), 'Enter') },
      { name: 'double-click Team 1', act: () => dblclick(groupName('Team 1')) },
      { name: 'type the same name', act: () => typeInto(groupRename(), 'Team 1') },
      { name: 'leave the field', act: () => leave(groupRename()) },
      { name: 'double-click Second', act: () => dblclick(groupName('Second')) },
      { name: 'type nothing', act: () => typeInto(groupRename(), '   ') },
      { name: 'Enter', act: () => void key(groupRename(), 'Enter') },
      { name: 'remove Team 1', act: () => click(groupRow('Team 1')?.querySelector('button[title="Remove team"]') ?? null) },
      { name: 'add an empty team', act: () => click(button('+ Add Empty Team')) },
    ],
  });
  add({
    id: 'TeamManagementModal teams: Escape while renaming also closes the modal',
    view: modal({ groups: twoGroups }),
    steps: [
      { name: 'double-click Team 2', act: () => dblclick(groupName('Team 2')) },
      { name: 'type', act: () => typeInto(groupRename(), 'Other') },
      { name: 'Escape', act: () => void key(groupRename(), 'Escape') },
    ],
  });

  // the members: the label (D24), enable, rename, remove, a data source
  add({
    id: 'TeamManagementModal members: the label case, each source’s current dataset',
    view: modal({ groups: twoGroups }),
    steps: [
      { name: 'expand player-a', act: () => click(memberButton('player-a', 'Expand to change data source')) },
      { name: 'expand Harbours', act: () => click(memberButton('Harbours', 'Expand to change data source')) },
      { name: 'expand Player F', act: () => click(memberButton('Player F', 'Expand to change data source')) },
      { name: 'expand the unnamed', act: () => click(memberRow('(unnamed)')?.querySelector('button') ?? null) },
      { name: 'collapse player-a', act: () => click(memberButton('player-a', 'Collapse')) },
    ],
  });
  add({
    id: 'TeamManagementModal members: enable and disable, rename, remove',
    view: modal({ groups: twoGroups }),
    steps: [
      { name: 'disable player-a', act: () => click(memberButton('player-a', 'Click to disable')) },
      { name: 'enable Harbours', act: () => click(memberButton('Harbours', 'Click to enable')) },
      { name: 'double-click Player F', act: () => dblclick(memberRow('Player F')?.querySelector('span.flex-1') ?? null) },
      { name: 'type a name', act: () => typeInto(memberRename(), ' player-f2  ') },
      { name: 'Enter', act: () => void key(memberRename(), 'Enter') },
      { name: 'double-click the unnamed', act: () => dblclick(memberRow('(unnamed)')?.querySelector('span.flex-1') ?? null) },
      { name: 'leave it unchanged', act: () => leave(memberRename()) },
      { name: 'remove Harbours', act: () => click(memberButton('Harbours', 'Remove member')) },
    ],
  });
  add({
    id: 'TeamManagementModal members: a member’s data source from its picker (the label case after)',
    view: modal({ groups: twoGroups }),
    steps: [
      { name: 'expand the unnamed', act: () => click(memberRow('(unnamed)')?.querySelector('button') ?? null) },
      { name: 'the picker', act: () => focus(pickerFields()[0] ?? null) },
      { name: 'player-c', act: () => click(pickerRow('player-c')) },
      wait(30),
    ],
  });

  // adding a member inline
  add({
    id: 'TeamManagementModal add member: matched (Enter), matched (the button), unmatched, blank',
    view: modal({ groups: twoGroups }),
    steps: [
      { name: 'type', act: () => typeInto(addField('Team 2'), 'player-c') },
      { name: 'Enter', act: () => void key(addField('Team 2'), 'Enter') },
      wait(30),
      { name: 'type', act: () => typeInto(addField('Team 2'), '  PLAYER-D ') },
      { name: 'Add', act: () => click(groupRow('Team 2')?.querySelector('button.bg-accent-orange\\/20') ?? null) },
      wait(30),
      { name: 'type an unknown name', act: () => typeInto(addField('Team 2'), 'zzqx') },
      { name: 'Enter', act: () => void key(addField('Team 2'), 'Enter') },
      wait(30),
      { name: 'another key', act: () => void key(addField('Team 2'), 'a') },
      { name: 'blank, Enter', act: () => typeInto(addField('Team 2'), '   ') },
      { name: 'Enter', act: () => void key(addField('Team 2'), 'Enter') },
      wait(30),
      { name: 'expand the new player-c', act: () => click(memberButton('player-c', 'Expand to change data source')) },
    ],
  });
  add({
    id: 'TeamManagementModal add member: the user list fails',
    view: modal({ groups: twoGroups }, {}, undefined, failing('fetchUserList')),
    steps: [
      { name: 'type', act: () => typeInto(addField('Team 2'), 'player-c') },
      { name: 'Enter', act: () => void key(addField('Team 2'), 'Enter') },
      wait(30),
    ],
  });
  add({
    id: 'TeamManagementModal add member: slow, the spinner and the disabled field',
    view: modal({ groups: twoGroups }, {}, undefined, slowUsers(120)),
    steps: [
      { name: 'type', act: () => typeInto(addField('Team 2'), 'player-c') },
      { name: 'Enter', act: () => void key(addField('Team 2'), 'Enter') },
      { name: 'Enter again while loading', act: () => void key(addField('Team 2'), 'Enter') },
      wait(400),
    ],
  });

  add({
    id: 'TeamManagementModal phone: the sheet and the teams',
    viewport: 'phone',
    view: modal({ groups: twoGroups }),
    steps: [{ name: 'expand player-a', act: () => click(memberButton('player-a', 'Expand to change data source')) }],
  });

  // ─── EntityCard ───

  const entityCard = (o: { summary?: string; collapsed?: boolean }) => (log: Log) => {
    const [collapsed, setCollapsed] = createSignal(o.collapsed ?? true);
    return (
      <k.EntityCard
        name="player-a"
        color={k.getColor(3)}
        summary={o.summary}
        isCollapsed={collapsed()}
        onToggle={() => {
          log('onToggle');
          setCollapsed((c) => !c);
        }}
        onRemove={() => log('onRemove')}
      >
        <p>the card's body</p>
      </k.EntityCard>
    );
  };
  add({
    id: 'EntityCard: collapsed, a summary; toggled, removed (the toggle not)',
    view: entityCard({ summary: '12 pts' }),
    steps: [
      { name: 'toggle', act: () => click($('div.cursor-pointer')) },
      { name: 'remove', act: () => click($('button')) },
      { name: 'toggle', act: () => click($('div.cursor-pointer')) },
    ],
  });
  add({ id: 'EntityCard: open, no summary', view: entityCard({ collapsed: false }) });

  // ─── The roster's search and paste (@tpg-kit/import's
  // searchDatasetSources and classifyRosterPaste), last so the earlier recordings keep their frames:
  // ties between the sources and inside one, a score exactly at the threshold and one just over it,
  // each source's limit, and the pastes no case above makes (a line and a break, CRLF line ends,
  // blank lines only).
  const file = (id: string, name: string): MockDataset => ({
    id,
    name,
    points: [EIFFEL, COLOSSEUM],
    createdAt: CLOCK - 86_400_000,
    modifiedAt: CLOCK - 3_600_000,
  });
  const tracked = (name: string): MockPlayer => ({ id: `tracker:${name.toLowerCase().replace(/ /g, '-')}`, name, points: [TOKYO_TOWER] });
  add({
    id: 'DatasetsPlayers search: a player, a community CSV and a file tie at 0 (players, community, files); equal players keep their order',
    view: playersCard({}, { players: ['Player F', 'player-a', 'player-b', 'player-c', 'player-d'].map(tracked), datasets: [file('dataset-7', 'Player F')] }),
    steps: [pOpen, pType('Player F'), pRow('Player F'), wait(30)],
  });
  add({
    id: 'DatasetsPlayers search: a community CSV and a file tie ahead of the players (community, files, players)',
    view: playersCard({}, { datasets: [file('dataset-7', 'Player A')] }),
    steps: [pOpen, pType('Player A')],
  });
  add({
    id: 'DatasetsPlayers search: files exactly at the threshold are in, in their order; just over it, out',
    view: playersCard(
      {},
      { datasets: [file('dataset-7', 'Harbouz'), file('dataset-8', 'Harbou'), file('dataset-9', 'Harbours'), file('dataset-10', 'Harbo')] },
    ),
    steps: [pOpen, pType('harbxx'), pRow('Harbo'), wait(30)],
  });
  add({
    id: 'DatasetsPlayers search: six players fit, the best five; five files fit, the best four; a tie, players first',
    view: playersCard(
      {},
      {
        players: ['harbour-a', 'harbour-b', 'harbour-c', 'harbour-d', 'harbour-e', 'harbour-f'].map(tracked),
        datasets: ['Harbour 1', 'Harbour 2', 'Harbour 3', 'Harbour 4', 'Harbour 5'].map((name, i) => file(`dataset-${i + 7}`, name)),
      },
    ),
    steps: [pOpen, pType('harbour')],
  });
  add({
    id: 'DatasetsPlayers paste: one line and a line break (no rows)',
    view: playersCard(),
    steps: [pOpen, pPaste('a line and a break', 'player-a\n'), wait(MATCHED)],
  });
  add({
    id: 'DatasetsPlayers paste: names with CRLF line ends',
    view: playersCard(),
    steps: [pOpen, pPaste('names with CRLF', 'player-a\r\nplayer-c\r\n'), wait(MATCHED), pRow('Add 2 matched players'), wait(30)],
  });
  add({
    id: 'DatasetsPlayers paste: a Discord thread with CRLF line ends',
    view: playersCard(),
    steps: [pOpen, pPaste('a thread with CRLF', THREAD.replace(/\n/g, '\r\n')), wait(MATCHED)],
  });
  add({
    id: 'DatasetsPlayers paste: blank lines only are an empty field (browsing)',
    view: playersCard(),
    steps: [pOpen, pPaste('blank lines', '  \n \n\t'), wait(MATCHED), pRow('Add a blank player')],
  });

  return out;
}
