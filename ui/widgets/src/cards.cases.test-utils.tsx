// The equivalence cases of the community and Games cards. The community cards (the visibility
// panel and its badge, the disclaimer, a community CSV's card, the server picker, the publish picker),
// ShareLinkButton, and the Games cards (Avatar, the badges, the submission tag, Stat and FormatChip,
// OverviewCard and GameCard, SeasonCard, PreGamePanel, StandingsTable with useCountUp, RoundSelector,
// RoundLeaderboard, Hero, Collapsible). cards.equivalence.test.tsx plays them; a case uses only
// props, DOM events and the Kit.
//
// The services: each case builds its own createMockServices() (the Kit's) with localStorage as its
// `storage`, as the shell passes it, and renders under the Kit's Provide, the ServicesProvider. A
// case's own stand-ins (a slow or failing dataset, a migration that copies a file) wrap the services
// the components read.
//
// The cards link with a plain <a href>, whose click the router takes, so every case renders inside a
// router of its own on a memory history (`routed`, router.test-utils.tsx: following a link never
// leaves the page, and `where` logs where the router went). Before any
// case, each side's test file freezes Date at CLOCK, the mock's epoch (the cards' relative times and
// the live rounds read it). Timers stay real: only the publish picker's 2 s poll and the share
// button's 2 s "Link copied" are waited for. The count-up animates on requestAnimationFrame, which a
// case replaces with frames it runs at chosen timestamps (`frames`), or skips with reduced motion
// (`reducedMotion`); the share button's cases stub navigator.share and the clipboard (`browser`).
// Each case puts back what it replaced when it unmounts.
//
// All synthetic (D24): the mock's cast, ids, servers and datasets; public landmarks;
// example.invalid. No number shown through toLocaleString() reaches 1,000.
import { useLocation } from '@solidjs/router';
import { routed } from './router.test-utils';
import type { Game, Round, ScoredSubmission, SeasonStanding } from '@tpg-kit/board';
import type { JSX } from '@solidjs/web';
import { createSignal, onCleanup, Show } from 'solid-js';
import { $, $$, type Case, click, key, type Log, typeInto } from './equiv.test-utils';
import type { createMockServices as CreateMockServices, MockDataset, MockServicesControl, MockServicesOptions } from './mock';
import type { Services } from './services';

/** The components the cases play on (the Kit). */
// biome-ignore lint/suspicious/noExplicitAny: the components are taken as they are.
type C = (props: any) => JSX.Element;
export interface Kit {
  VisibilityPanel: C;
  VisibilityBadge: C;
  DisclaimerBanner: C;
  CommunityCsvCard: C;
  ServerSelect: C;
  PublishFromEditorPicker: C;
  ShareLinkButton: C;
  Avatar: C;
  Collapsible: C;
  FormatChip: C;
  GameCard: C;
  Hero: C;
  LiveBadge: C;
  OverviewCard: C;
  PreGamePanel: C;
  RoundLeaderboard: C;
  RoundSelector: C;
  SeasonCard: C;
  SoonBadge: C;
  StandingsTable: C;
  Stat: C;
  SubmissionTag: C;
  useCountUp: (target: () => number, durationMs?: number) => () => number;
  createMockServices: typeof CreateMockServices;
  /** Puts the services where the side's components read them. */
  Provide: (props: { services: Services; children: JSX.Element }) => JSX.Element;
}

/** The mock's clock (MOCK_EPOCH, 2030-03-14T12:00:00Z): Date is frozen here while the cases run. */
export const CLOCK = Date.UTC(2030, 2, 14, 12, 0, 0);
const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** The cast's ids (the allowlisted synthetic ones). */
const ID = {
  owner: '100000000000000001',
  member: '100000000000000002',
  outsider: '100000000000000003',
  admin: '100000000000000004',
  noScope: '100000000000000005',
  host: '100000000000000006',
  spare: '100000000000000007',
} as const;

// jsdom has no scrolling: the router scrolls to the top when a link is followed.
Object.defineProperty(window, 'scrollTo', { configurable: true, value: () => {} });

const settle = (ms = 30) => new Promise<void>((r) => setTimeout(r, ms));
const wait = (ms: number, name = `wait ${ms} ms`) => ({ name, act: () => settle(ms) });
const byText = (selector: string, text: string) => $$(selector).find((e) => e.textContent?.trim() === text) ?? null;
const button = (text: string) => byText('button', text);
const focus = (e: Element | null) => (e as HTMLElement | null)?.focus();
const blur = (e: Element | null) => (e as HTMLElement | null)?.blur();

/** Where the router is: the last case's location, set by <Where/> inside its router. */
let location: (() => string) | null = null;
function Where() {
  const l = useLocation();
  location = () => `${l.pathname}${l.search}`;
  return null;
}
const where = { name: 'where the router went', act: (log: Log) => log(`at ${location?.() ?? '?'}`) };
/** A field's value is a property, which the recording doesn't show: log it. */
const field = (label: string, get: () => Element | null) => ({
  name: `read ${label}`,
  act: (log: Log) => log(`${label} ${JSON.stringify((get() as HTMLInputElement | null)?.value ?? null)}`),
});

type Control = MockServicesControl;
/** Fresh mock services for a case, with localStorage as their storage (as the shell's). */
function services(k: Kit, options: MockServicesOptions = {}, setup?: (c: Control) => void, wrap?: (s: Services) => Services): Services {
  const made = k.createMockServices(options);
  setup?.(made.control);
  const s = { ...made.services, storage: localStorage };
  return wrap ? wrap(s) : s;
}

// ─── the browser's parts a case replaces ───

/**
 * requestAnimationFrame replaced by frames the case runs itself, at the timestamps it picks
 * (`run(ts)` calls every frame requested so far). A cancelled frame is logged.
 */
function frames(log: Log): { run(ts: number): void } {
  const queue = new Map<number, FrameRequestCallback>();
  let next = 1;
  const raf = Object.getOwnPropertyDescriptor(globalThis, 'requestAnimationFrame');
  const caf = Object.getOwnPropertyDescriptor(globalThis, 'cancelAnimationFrame');
  Object.defineProperty(globalThis, 'requestAnimationFrame', {
    configurable: true,
    writable: true,
    value: (cb: FrameRequestCallback) => {
      queue.set(next, cb);
      return next++;
    },
  });
  Object.defineProperty(globalThis, 'cancelAnimationFrame', {
    configurable: true,
    writable: true,
    value: (id: number) => void (queue.delete(id) && log(`frame ${id} cancelled`)),
  });
  onCleanup(() => {
    if (raf) Object.defineProperty(globalThis, 'requestAnimationFrame', raf);
    if (caf) Object.defineProperty(globalThis, 'cancelAnimationFrame', caf);
  });
  return {
    run(ts) {
      const due = [...queue.values()];
      queue.clear();
      for (const cb of due) cb(ts);
    },
  };
}
const frameAt = (f: () => { run(ts: number): void }, ts: number) => ({ name: `a frame at ${ts} ms`, act: () => f().run(ts) });

/** The page asks for reduced motion (prefers-reduced-motion: reduce); everything else untouched. */
function reducedMotion() {
  const original = window.matchMedia;
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    value: (media: string) =>
      media === '(prefers-reduced-motion: reduce)' ? { media, matches: true, addEventListener: () => {}, removeEventListener: () => {} } : original(media),
  });
  onCleanup(() => Object.defineProperty(window, 'matchMedia', { configurable: true, value: original }));
}

type Share = 'none' | 'ok' | 'abort' | 'refused' | 'thrown string';
const originalWarn = console.warn;
/**
 * navigator.share (absent, or answering as `share` says) and the clipboard (taking or refusing the
 * text), both logging what they're handed; copyToClipboard's warning is logged too. The page's URL
 * is `path`.
 */
function browser(log: Log, share: Share, clipboard: 'ok' | 'refused' = 'ok', path = '/games/7?season=2') {
  const had = { share: Object.getOwnPropertyDescriptor(navigator, 'share'), clipboard: Object.getOwnPropertyDescriptor(navigator, 'clipboard') };
  history.replaceState(null, '', path);
  if (share === 'none') delete (navigator as { share?: unknown }).share;
  else
    Object.defineProperty(navigator, 'share', {
      configurable: true,
      value: async (data: ShareData) => {
        log(`share ${JSON.stringify(data)}`);
        if (share === 'abort') throw Object.assign(new Error('Share canceled'), { name: 'AbortError' });
        if (share === 'refused') throw Object.assign(new Error('Permission denied'), { name: 'NotAllowedError' });
        if (share === 'thrown string') throw 'no share';
      },
    });
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: {
      writeText: async (text: string) => {
        log(`clipboard ${JSON.stringify(text)}`);
        if (clipboard === 'refused') throw new Error('Document is not focused.');
      },
    },
  });
  console.warn = (...args: unknown[]) =>
    args[0] === 'Clipboard copy failed:' ? log(`warn ${args.map((a) => (a instanceof Error ? a.message : String(a))).join(' ')}`) : originalWarn(...args);
  onCleanup(() => {
    if (had.share) Object.defineProperty(navigator, 'share', had.share);
    else delete (navigator as { share?: unknown }).share;
    if (had.clipboard) Object.defineProperty(navigator, 'clipboard', had.clipboard);
    else delete (navigator as { clipboard?: unknown }).clipboard;
    console.warn = originalWarn;
    history.replaceState(null, '', '/');
  });
}

/** Makes localStorage throw on every read and write while the case is mounted (a blocked or full storage). */
function throwingStorage(log: Log) {
  const proto = Storage.prototype;
  const { getItem, setItem } = proto;
  proto.getItem = function (this: Storage, k: string) {
    log(`storage refused a read of ${k}`);
    throw new DOMException('blocked', 'SecurityError');
  };
  proto.setItem = function (this: Storage, k: string) {
    log(`storage refused a write of ${k}`);
    throw new DOMException('full', 'QuotaExceededError');
  };
  onCleanup(() => {
    proto.getItem = getItem;
    proto.setItem = setItem;
  });
}

// ─── data ───

type Visibility = 'public' | 'private' | 'list';
/** A community CSV's meta as the list gives it: player-b's, by default. */
const csvMeta = (o: Record<string, unknown> = {}) => ({
  schema_version: 1,
  discord_id: ID.member,
  display_name: 'player-b',
  display_name_source: 'discord_username',
  username: 'player-b',
  point_count: 214,
  countries: ['DE', 'GB'],
  country_count: 2,
  continents: ['EU'],
  continent_count: 1,
  last_updated_ms: CLOCK - 3 * DAY,
  visibility: 'public',
  ...o,
});

const EIFFEL = { lat: 48.8584, lng: 2.2945, description: 'Eiffel Tower' };
const COLOSSEUM = { lat: 41.8902, lng: 12.4922, description: 'Colosseum' };
const TOKYO_TOWER = { lat: 35.6586, lng: 139.7454, description: 'Tokyo Tower' };
const dataset = (id: string, name: string, points: { lat: number; lng: number; description?: string }[], modifiedAt = CLOCK - DAY): MockDataset => ({
  id,
  name,
  points,
  createdAt: CLOCK - 10 * DAY,
  modifiedAt,
});
const HARBOURS = dataset('dataset-2', 'Harbours', [EIFFEL, COLOSSEUM]);
const COASTS = dataset('dataset-3', 'Coasts', [TOKYO_TOWER], CLOCK - 2 * HOUR);
/** A dataset whose rows have no location. */
const EMPTY = dataset('dataset-empty', 'Empty sheet', []);
/** A dataset the community CSV check refuses (a latitude past the pole). */
const OFF_THE_MAP = dataset('dataset-bad', 'Off the map', [EIFFEL, { lat: 95, lng: 2.2945, description: 'Past the pole' }]);

const GAME: Game = { id: 7, name: 'Example TPG', admDivisionName: null, leaderboardLink: null, serverId: null, submissionsChannel: null };
const round = (number: number, country: string | null, o: Partial<Round> = {}): Round => ({
  number,
  game: 7,
  target: { lat: 48.8584, lng: 2.2945 },
  season: 2,
  ongoing: false,
  country,
  startTs: CLOCK - (10 - number) * DAY,
  endTs: CLOCK - (9 - number) * DAY,
  water: false,
  ...o,
});
/** Round 4, live: ongoing and ending tomorrow. */
const LIVE = round(4, 'FR', { ongoing: true, endTs: CLOCK + DAY });

/** n roster entries, player-a … (stable keys, as a board's competitors have). */
const roster = (n: number) =>
  Array.from({ length: n }, (_, i) => ({ key: `competitor-${String.fromCharCode(97 + i)}`, name: `player-${String.fromCharCode(97 + i)}` }));

const standing = (name: string, discordId: string, rank: number, totalPoints: number, o: Partial<SeasonStanding> = {}): SeasonStanding => ({
  discordId,
  name,
  rank,
  totalPoints,
  roundsPlayed: 6,
  wins: Math.max(0, 4 - rank),
  podiums: Math.max(0, 6 - rank),
  fives: rank === 1 ? 2 : 0,
  avgPlace: rank + 0.5,
  bestPlace: 1,
  ...o,
});
const STANDINGS: SeasonStanding[] = [
  standing('Player A', ID.owner, 1, 842),
  standing('player-b', ID.member, 2, 612),
  standing('Player C', ID.outsider, 3, 471),
  standing('player-d', ID.admin, 4, 395),
  standing('player-e', ID.noScope, 5, 125, { avgPlace: 4.25 }),
];
/** 18 rows past the podium: the rows' animation delay reaches its cap. */
const MANY_STANDINGS: SeasonStanding[] = Array.from({ length: 21 }, (_, i) => {
  const letters = `${String.fromCharCode(97 + Math.floor(i / 26))}${String.fromCharCode(97 + (i % 26))}`;
  return standing(`player-${letters}`, `id-${letters}`, i + 1, 840 - i * 40);
});

const submission = (discordId: string, place: number, distanceKm: number, total: number, o: Partial<ScoredSubmission> = {}): ScoredSubmission => ({
  discordId,
  coord: { lat: 48.8584, lng: 2.2945 },
  place,
  isTie: false,
  is5k: false,
  isAntipode5k: false,
  distanceKm,
  points: { distance: total * 0.75, ranking: total * 0.25, bonus: 0, total },
  ...o,
});
const FIELD: ScoredSubmission[] = [
  submission(ID.owner, 1, 0.42, 612, { is5k: true, points: { distance: 450, ranking: 125, bonus: 37.5, total: 612.5 } }),
  submission(ID.member, 2, 9.95, 471),
  submission(ID.outsider, 3, 10, 395, { isAntipode5k: true }),
  submission(ID.admin, 4, 214.6, 125),
  submission(ID.noScope, 5, 842.4, 87, { points: { distance: 0, ranking: 87, bonus: 0, total: 87 } }),
];
const NAMES = new Map([
  [ID.owner, 'Player A'],
  [ID.member, 'player-b'],
  [ID.outsider, 'Player C'],
  [ID.admin, ''],
]);

export function cases(k: Kit): Case[] {
  const out: Case[] = [];
  const add = (c: Case) => out.push(c);
  /** A case over fresh mock services, inside a router. */
  const withServices =
    (view: (log: Log) => JSX.Element, options: MockServicesOptions = {}, setup?: (c: Control) => void, wrap?: (s: Services) => Services) =>
    (log: Log) => {
      const s = services(k, options, setup, wrap);
      return routed(() => (
        <k.Provide services={s}>
          <Where />
          {view(log)}
        </k.Provide>
      ));
    };

  // ─── VisibilityBadge ───

  for (const [label, props] of [
    ['public', { visibility: 'public' }],
    ['no visibility (an older meta)', {}],
    ['private', { visibility: 'private' }],
    ['private, md', { visibility: 'private', size: 'md' }],
    ['list', { visibility: 'list' }],
    ['list, md', { visibility: 'list', size: 'md' }],
  ] as const)
    add({ id: `VisibilityBadge: ${label}`, view: withServices(() => <k.VisibilityBadge {...props} />) });

  {
    const order: (Visibility | undefined)[] = ['public', 'private', 'list', undefined];
    let set: (v: Visibility | undefined) => void = () => {};
    add({
      id: 'VisibilityBadge: following its props',
      view: withServices(() => {
        const [v, setV] = createSignal<Visibility | undefined>('public');
        const [size, setSize] = createSignal<'sm' | 'md'>('sm');
        set = setV;
        return (
          <>
            <k.VisibilityBadge visibility={v()} size={size()} />
            <button type="button" id="size" onClick={() => setSize((s) => (s === 'sm' ? 'md' : 'sm'))}>
              size
            </button>
          </>
        );
      }),
      steps: [
        ...order.slice(1).map((v) => ({ name: `visibility ${v ?? 'unset'}`, act: () => set(v) })),
        { name: 'private again', act: () => set('private') },
        { name: 'size md', act: () => click($('#size')) },
        { name: 'list at md', act: () => set('list') },
      ],
    });
  }

  // ─── DisclaimerBanner ───

  add({ id: 'DisclaimerBanner: the banner', view: withServices(() => <k.DisclaimerBanner />) });

  // ─── CommunityCsvCard ───

  const card = (props: Record<string, unknown>, log: Log) => (
    <k.CommunityCsvCard
      {...props}
      onView={props.onView === undefined ? undefined : () => log('onView')}
      onUse={props.onUse === undefined ? undefined : () => log('onUse')}
    />
  );

  add({
    id: 'CommunityCsvCard: a public CSV, signed out (its server not shown)',
    view: withServices((log) => card({ meta: csvMeta({ server: 'guild-a' }) }, log)),
  });
  add({
    id: 'CommunityCsvCard: tagged with a server you are in',
    view: withServices((log) => card({ meta: csvMeta({ server: 'guild-a' }) }, log), { signedInAs: 'member' }),
  });
  add({
    id: 'CommunityCsvCard: tagged by its label',
    view: withServices((log) => card({ meta: csvMeta({ server: 'SERVER-B' }) }, log), { signedInAs: 'owner' }),
  });
  add({
    id: 'CommunityCsvCard: tagged with a server you are not in',
    view: withServices((log) => card({ meta: csvMeta({ server: 'guild-b' }) }, log), { signedInAs: 'member' }),
  });
  add({
    id: 'CommunityCsvCard: tagged with an unknown server',
    view: withServices((log) => card({ meta: csvMeta({ server: 'guild-z' }) }, log), { signedInAs: 'owner' }),
  });
  add({
    id: 'CommunityCsvCard: signed in without the servers scope',
    view: withServices((log) => card({ meta: csvMeta({ server: 'guild-a' }) }, log), { signedInAs: 'noScope' }),
  });
  add({
    id: 'CommunityCsvCard: yours, private, with View and Use',
    view: withServices(
      (log) =>
        card(
          { meta: csvMeta({ discord_id: ID.owner, display_name: 'Player A', visibility: 'private', point_count: 3 }), isOwn: true, onView: true, onUse: true },
          log,
        ),
      {
        signedInAs: 'owner',
      },
    ),
    steps: [
      { name: 'View on map', act: () => click(button('View on map')) },
      { name: 'Use in analysis', act: () => click(button('Use in analysis')) },
    ],
  });
  add({
    id: 'CommunityCsvCard: shared with specific people, only View',
    view: withServices((log) => card({ meta: csvMeta({ visibility: 'list', allowed_users: [ID.owner] }), onView: true, isOwn: false }, log), {
      signedInAs: 'owner',
    }),
  });
  add({
    id: 'CommunityCsvCard: the times since it was updated, on a frozen clock',
    view: withServices((log) => (
      <>
        {[
          30 * SECOND,
          59 * SECOND,
          60 * SECOND,
          59 * MINUTE,
          60 * MINUTE,
          23 * HOUR,
          24 * HOUR,
          29 * DAY,
          30 * DAY,
          359 * DAY,
          360 * DAY,
          730 * DAY,
          -HOUR,
        ].map((ago, i) => card({ meta: csvMeta({ discord_id: `csv-${i}`, display_name: `csv ${i + 1}`, last_updated_ms: CLOCK - ago }) }, log))}
      </>
    )),
  });
  add({
    id: 'CommunityCsvCard: the Details link',
    view: withServices((log) => card({ meta: csvMeta() }, log)),
    steps: [{ name: 'Details', act: () => click(byText('a', 'Details →')) }, where],
  });
  {
    let ctl: Control | undefined;
    add({
      id: 'CommunityCsvCard: the server chip following a sign-in',
      view: withServices(
        (log) => card({ meta: csvMeta({ server: 'guild-a' }) }, log),
        {},
        (c) => (ctl = c),
      ),
      steps: [
        { name: 'sign in (member)', act: () => ctl?.signIn('member') },
        { name: 'sign in as someone outside it', act: () => ctl?.signIn('admin') },
        { name: 'sign out', act: () => ctl?.signOut() },
      ],
    });
  }
  {
    let set: (m: ReturnType<typeof csvMeta>) => void = () => {};
    add({
      id: 'CommunityCsvCard: following its meta',
      view: withServices(
        () => {
          const [m, setM] = createSignal(csvMeta());
          set = setM;
          return <k.CommunityCsvCard meta={m()} />;
        },
        { signedInAs: 'owner' },
      ),
      steps: [
        {
          name: 'more points, private, tagged',
          act: () => set(csvMeta({ point_count: 360, country_count: 3, continent_count: 2, visibility: 'private', server: 'guild-b' })),
        },
        { name: 'renamed, updated now', act: () => set(csvMeta({ display_name: 'player-b (new)', last_updated_ms: CLOCK })) },
      ],
    });
  }

  // ─── ServerSelect ───

  const select = () => $('select') as HTMLSelectElement | null;
  const readSelect = {
    name: 'read the selection',
    act: (log: Log) => {
      const s = select();
      log(`value ${JSON.stringify(s?.value ?? null)} index ${s?.selectedIndex ?? null}`);
    },
  };
  const choose = (value: string) => ({
    name: `choose ${JSON.stringify(value)}`,
    act: () => {
      const s = select() as HTMLSelectElement;
      s.value = value;
      s.dispatchEvent(new Event('change', { bubbles: true }));
    },
  });
  const calls = (ctl: () => Control | undefined) => ({
    name: 'what reached outside',
    act: (log: Log) => log(`calls ${JSON.stringify(ctl()?.calls() ?? null)}`),
  });
  const serverSelect = (props: Record<string, unknown>, log: Log) => (
    <k.ServerSelect {...props} onChange={(server: unknown) => log(`onChange ${JSON.stringify(server)}`)} />
  );

  for (const [label, signedInAs, props] of [
    ['signed out', undefined, { value: null }],
    ['signed out, a value set', undefined, { value: 'guild-a' }],
    ['two servers, none chosen', 'owner', { value: undefined }],
    ['a guild id you are in', 'owner', { value: 'guild-b' }],
    ['a label', 'owner', { value: 'SERVER-A' }],
    ['an alias, any case', 'owner', { value: 'Server-A-Cord' }],
    ['a server you are not in', 'member', { value: 'guild-b' }],
    ['an unknown server', 'owner', { value: 'guild-z' }],
    ['outside every TPG server', 'outsider', { value: '' }],
    ['without the servers scope', 'noScope', { value: 'guild-a' }],
    ['with a none choice', 'owner', { value: null, noneLabel: 'No server' }],
    ['with a none choice and a value', 'owner', { value: 'guild-a', noneLabel: 'No server' }],
    ['disabled, with a class', 'member', { value: 'guild-a', disabled: true, class: 'w-full bg-bg-tertiary text-sm' }],
  ] as const) {
    let ctl: Control | undefined;
    add({
      id: `ServerSelect: ${label}`,
      view: withServices(
        (log) => serverSelect(props, log),
        signedInAs ? { signedInAs } : {},
        (c) => (ctl = c),
      ),
      steps: [readSelect, calls(() => ctl)],
    });
  }
  add({
    id: 'ServerSelect: choosing a server, then none',
    view: withServices((log) => serverSelect({ value: 'guild-a', noneLabel: 'No server' }, log), { signedInAs: 'owner' }),
    steps: [choose('guild-b'), readSelect, choose(''), readSelect],
  });
  {
    let set: (v: string | null) => void = () => {};
    add({
      id: 'ServerSelect: the parent storing what was chosen',
      view: withServices(
        (log) => {
          const [v, setV] = createSignal<string | null>(null);
          set = setV;
          return (
            <k.ServerSelect
              value={v()}
              onChange={(s: { label: string } | null) => {
                log(`onChange ${s?.label ?? null}`);
                setV(s?.label ?? null);
              }}
            />
          );
        },
        { signedInAs: 'owner' },
      ),
      steps: [
        readSelect,
        choose('guild-a'),
        readSelect,
        { name: 'the parent sets another', act: () => set('guild-b') },
        readSelect,
        { name: 'and clears it', act: () => set(null) },
        readSelect,
      ],
    });
  }
  {
    let ctl: Control | undefined;
    add({
      id: 'ServerSelect: the servers arriving after a sign-in',
      view: withServices(
        (log) => serverSelect({ value: 'guild-a' }, log),
        {},
        (c) => (ctl = c),
      ),
      steps: [
        readSelect,
        { name: 'sign in (owner)', act: () => ctl?.signIn('owner') },
        readSelect,
        { name: 'sign in as someone outside it (admin)', act: () => ctl?.signIn('admin') },
        readSelect,
        { name: 'sign out', act: () => ctl?.signOut() },
        readSelect,
      ],
    });
  }

  // ─── PublishFromEditorPicker ───

  const picker = (props: Record<string, unknown>, log: Log) => (
    <k.PublishFromEditorPicker {...props} onPick={(pick: unknown) => log(`onPick ${JSON.stringify(pick)}`)} />
  );
  /** The services with a dataset's points answering after `ms` (real time), so its loading row shows. */
  const slowPoints =
    (ms: number) =>
    (s: Services): Services => ({
      ...s,
      sources: { ...s.sources, loadDatasetPoints: (id: string) => new Promise((r) => setTimeout(() => r(s.sources.loadDatasetPoints(id)), ms)) },
    });
  /** Every read of the dataset index logged. */
  const countedIndex =
    (log: () => Log) =>
    (s: Services): Services => ({
      ...s,
      sources: {
        ...s.sources,
        loadDatasetIndex: () => {
          const index = s.sources.loadDatasetIndex();
          log()(`index read (${index.length})`);
          return index;
        },
      },
    });
  const pick = (name: string) => ({
    name: `pick ${name}`,
    act: () => click($$('button').find((b) => b.querySelector('div.text-sm')?.textContent === name) ?? null),
  });

  add({ id: 'PublishFromEditorPicker: the datasets', view: withServices((log) => picker({}, log)) });
  add({
    id: 'PublishFromEditorPicker: no datasets yet, and the editor link',
    view: withServices((log) => picker({}, log), { datasets: [] }),
    steps: [{ name: 'Open the editor', act: () => click(byText('a', 'Open the editor')) }, where],
  });
  add({
    id: 'PublishFromEditorPicker: the one arriving from the editor, first',
    view: withServices((log) => picker({ highlightDatasetId: 'dataset-2' }, log), {
      datasets: [dataset('dataset-1', 'European landmarks', [EIFFEL]), HARBOURS, COASTS],
    }),
  });
  add({
    id: 'PublishFromEditorPicker: a highlight that is not there',
    view: withServices((log) => picker({ highlightDatasetId: 'dataset-x' }, log), { datasets: [HARBOURS, COASTS] }),
  });
  add({
    id: 'PublishFromEditorPicker: picking one',
    view: withServices((log) => picker({}, log), { datasets: [HARBOURS, COASTS] }),
    steps: [pick('Harbours'), pick('Coasts')],
  });
  add({
    id: 'PublishFromEditorPicker: a dataset without a location, then one that will not open',
    view: withServices(
      (log) => picker({}, log),
      { datasets: [EMPTY, HARBOURS] },
      undefined,
      (s) => ({
        ...s,
        sources: { ...s.sources, loadDatasetPoints: async (id: string) => (id === 'dataset-2' ? null : s.sources.loadDatasetPoints(id)) },
      }),
    ),
    steps: [pick('Empty sheet'), pick('Harbours')],
  });
  add({
    id: 'PublishFromEditorPicker: one the CSV check refuses, then a good one',
    view: withServices((log) => picker({}, log), { datasets: [OFF_THE_MAP, COASTS] }),
    steps: [pick('Off the map'), pick('Coasts')],
  });
  add({
    id: 'PublishFromEditorPicker: loading a slow one',
    view: withServices((log) => picker({ highlightDatasetId: 'dataset-3' }, log), { datasets: [HARBOURS, COASTS] }, undefined, slowPoints(80)),
    steps: [pick('Harbours'), { name: 'pick another while it loads (disabled)', act: () => click($$('button')[0]) }, wait(150)],
  });
  {
    let ctl: Control | undefined;
    let logTo: Log = () => {};
    add({
      id: 'PublishFromEditorPicker: the list kept fresh by its 2 s poll',
      view: withServices(
        (log) => {
          logTo = log;
          return picker({}, log);
        },
        { datasets: [HARBOURS] },
        (c) => (ctl = c),
        countedIndex(() => logTo),
      ),
      steps: [
        wait(1000, 'a second'),
        { name: 'a dataset added elsewhere (not shown yet)', act: () => ctl?.setDatasets([HARBOURS, COASTS]) },
        wait(2000, 'the next poll'),
        { name: 'renamed, its modifiedAt unchanged', act: () => ctl?.setDatasets([{ ...HARBOURS, name: 'Harbours (renamed)' }, COASTS]) },
        wait(2000, 'the next poll (the list unchanged)'),
        { name: 'edited (a new modifiedAt)', act: () => ctl?.setDatasets([{ ...HARBOURS, name: 'Harbours (renamed)', modifiedAt: CLOCK }, COASTS]) },
        wait(2000, 'the next poll (the list follows)'),
      ],
    });
  }
  {
    let ctl: Control | undefined;
    let logTo: Log = () => {};
    let setShown: (v: boolean) => void = () => {};
    add({
      id: 'PublishFromEditorPicker: the old editor files copied in, and the poll stopping when it unmounts',
      view: withServices(
        (log) => {
          logTo = log;
          const [shown, show] = createSignal(true);
          setShown = show;
          return <Show when={shown()}>{picker({}, log)}</Show>;
        },
        { datasets: [HARBOURS] },
        (c) => (ctl = c),
        (s) =>
          countedIndex(() => logTo)({
            ...s,
            sources: {
              ...s.sources,
              // the old editor's files become a dataset while the copy runs
              migrateLegacyFiles: () =>
                new Promise((r) =>
                  setTimeout(() => {
                    ctl?.setDatasets([HARBOURS, dataset('dataset-legacy', 'Copied from the old editor', [TOKYO_TOWER])]);
                    logTo('the copy finished');
                    r({ files: 1, points: 1 });
                  }, 60),
                ),
            },
          }),
      ),
      steps: [wait(120, 'the copy'), { name: 'unmount it', act: () => setShown(false) }, wait(2500, 'past the next poll')],
    });
  }

  // ─── VisibilityPanel ───

  const header = () => $('button[aria-expanded]');
  const open = { name: 'open it', act: () => click(header()) };
  const option = (label: string) => ({
    name: `choose ${label}`,
    act: () => click($$('button').find((b) => b.querySelector('span.text-sm')?.textContent === label) ?? null),
  });
  const save = { name: 'Save changes', act: () => click(button('Save changes')) };
  const pasteLink = { name: 'Have a Discord ID instead?', act: () => click(button('Have a Discord ID instead?')) };
  const pasteInput = () => $('input[inputmode="numeric"]');
  const pasteId = (value: string) => [
    { name: `type ${JSON.stringify(value)}`, act: () => typeInto(pasteInput(), value) },
    { name: 'Add', act: () => click(button('Add')) },
  ];
  const removeChip = (label: string) => ({ name: `remove ${label}`, act: () => click($(`button[aria-label="Remove ${label}"]`)) });
  const search = () => $('input[placeholder="Add by name…"]');
  const searchFor = (text: string) => [
    // blurred first: jsdom sends no focus event to the field that already has it
    {
      name: 'focus the search',
      act: () => {
        blur(search());
        focus(search());
      },
    },
    { name: `search ${JSON.stringify(text)}`, act: () => typeInto(search(), text) },
  ];
  const result = (name: string) => ({
    name: `pick ${name}`,
    act: () => click($$('div.cursor-pointer').find((d) => d.querySelector('span.text-sm')?.textContent === name) ?? null),
  });

  interface PanelOptions {
    visibility: Visibility;
    allowed?: readonly string[];
    isSaving?: boolean;
    saveError?: string | null;
    /** The parent adopts what was saved as the new initial state (as My CSV does after a save). */
    adopt?: boolean;
  }
  let panelParent: { setVisibility(v: Visibility): void; setAllowed(a: string[]): void; setSaving(v: boolean): void; setError(e: string | null): void } | null =
    null;
  const panel = (o: PanelOptions, log: Log) => {
    const [visibility, setVisibility] = createSignal(o.visibility);
    const [allowed, setAllowed] = createSignal<string[]>([...(o.allowed ?? [])]);
    const [saving, setSaving] = createSignal(o.isSaving ?? false);
    const [error, setError] = createSignal(o.saveError ?? null);
    panelParent = { setVisibility, setAllowed, setSaving, setError };
    return (
      <k.VisibilityPanel
        initialVisibility={visibility()}
        initialAllowedUsers={allowed()}
        isSaving={saving()}
        saveError={error()}
        onSave={(v: Visibility, ids: string[]) => {
          log(`onSave ${v} ${ids.length > 7 ? `${ids.length} ids` : JSON.stringify(ids)}`);
          if (o.adopt) {
            setVisibility(v);
            setAllowed(ids);
          }
        }}
      />
    );
  };
  const parent = (name: string, fn: (p: NonNullable<typeof panelParent>) => void) => ({ name, act: () => fn(panelParent!) });

  for (const [label, o] of [
    ['public', { visibility: 'public' }],
    ['just me', { visibility: 'private' }],
    ['shared with nobody yet', { visibility: 'list', allowed: [] }],
    ['shared with one person', { visibility: 'list', allowed: [ID.owner] }],
  ] as const)
    add({ id: `VisibilityPanel: ${label}, folded`, view: withServices((log) => panel(o, log)) });
  add({
    id: 'VisibilityPanel: shared with two, opened and folded again',
    view: withServices((log) => panel({ visibility: 'list', allowed: [ID.owner, ID.host] }, log)),
    steps: [open, { name: 'fold it', act: () => click(header()) }, open],
  });
  add({
    id: 'VisibilityPanel: choosing another option, saving, and back',
    view: withServices((log) => panel({ visibility: 'public' }, log)),
    steps: [open, option('Just me'), save, option('Public'), option('Specific people'), save],
  });
  add({
    id: 'VisibilityPanel: adding people from the search',
    view: withServices((log) => panel({ visibility: 'public' }, log)),
    steps: [
      open,
      option('Specific people'),
      ...searchFor('player-b'),
      result('player-b'),
      field('the search', search),
      ...searchFor('player-d'),
      result('player-d'),
      ...searchFor('player-b'),
      result('player-b'),
      save,
    ],
  });
  add({
    id: 'VisibilityPanel: the search with the keyboard',
    view: withServices((log) => panel({ visibility: 'list', allowed: [ID.owner] }, log)),
    steps: [
      open,
      { name: 'focus the search', act: () => focus(search()) },
      { name: 'ArrowDown', act: () => key(search(), 'ArrowDown') },
      { name: 'ArrowDown', act: () => key(search(), 'ArrowDown') },
      { name: 'Enter', act: () => key(search(), 'Enter') },
      save,
    ],
  });
  add({
    id: 'VisibilityPanel: pasting an id',
    view: withServices((log) => panel({ visibility: 'list', allowed: [ID.owner] }, log)),
    steps: [
      open,
      pasteLink,
      ...pasteId('not an id'),
      { name: 'typing clears the error', act: () => typeInto(pasteInput(), '1000') },
      ...pasteId('1000000000000000'),
      ...pasteId(` ${ID.outsider} `),
      field('the id field', pasteInput),
      ...pasteId(ID.outsider),
      ...pasteId(ID.owner),
      { name: 'Cancel', act: () => click(button('Cancel')) },
      pasteLink,
      field('the id field', pasteInput),
      save,
    ],
  });
  add({
    id: 'VisibilityPanel: removing people',
    view: withServices((log) => panel({ visibility: 'list', allowed: [ID.owner, ID.host] }, log)),
    steps: [open, removeChip('Anonymous #0001'), removeChip('Anonymous #0006'), save],
  });
  add({
    id: 'VisibilityPanel: a full allow list',
    view: withServices((log) =>
      panel(
        {
          visibility: 'list',
          // 50 entries: the cast's first id and 49 more (not numbers: only a pasted id is checked)
          allowed: [
            ID.owner,
            ...Array.from({ length: 49 }, (_, i) => `user-${String.fromCharCode(97 + Math.floor(i / 26))}${String.fromCharCode(97 + (i % 26))}`),
          ],
        },
        log,
      ),
    ),
    steps: [
      open,
      pasteLink,
      ...pasteId(ID.outsider),
      field('the id field', pasteInput),
      ...searchFor('player-c'),
      result('player-c'),
      removeChip('Anonymous #0001'),
      ...pasteId(ID.outsider),
      save,
    ],
  });
  add({
    id: 'VisibilityPanel: saving and a failed save',
    view: withServices((log) => panel({ visibility: 'public' }, log)),
    steps: [
      open,
      option('Just me'),
      parent('the parent starts saving', (p) => p.setSaving(true)),
      parent('the save fails', (p) => {
        p.setSaving(false);
        p.setError('Network error — try again.');
      }),
      option('Public'),
      parent('the parent clears the error', (p) => p.setError(null)),
    ],
  });
  add({
    id: 'VisibilityPanel: a save the parent adopts',
    view: withServices((log) => panel({ visibility: 'public', adopt: true }, log)),
    steps: [
      open,
      option('Specific people'),
      pasteLink,
      ...pasteId(ID.host),
      save,
      ...pasteId('x'),
      parent('the parent sends what it saved', (p) => p.setAllowed([ID.host, ID.spare])),
    ],
  });
  add({
    id: 'VisibilityPanel: public keeps the allow list but saves none',
    view: withServices((log) => panel({ visibility: 'list', allowed: [ID.owner, ID.host] }, log)),
    steps: [open, option('Public'), save, option('Specific people')],
  });
  add({
    id: 'VisibilityPanel: public, an allow list kept from before (not a change while public)',
    view: withServices((log) => panel({ visibility: 'public', allowed: [ID.owner] }, log)),
    steps: [open, option('Specific people'), removeChip('Anonymous #0001'), option('Public'), option('Specific people'), save],
  });
  add({
    id: 'VisibilityPanel: an error shown while folded',
    view: withServices((log) => panel({ visibility: 'private', saveError: 'Network error — try again.' }, log)),
    steps: [open],
  });

  // ─── ShareLinkButton ───

  for (const [label, share, clipboard, props, steps] of [
    ['without navigator.share: copy link', 'none', 'ok', {}, [wait(2100, 'two seconds')]],
    // "Link copied" lasts 2 s: still there at 1.9 s (a reset at 1.5 s isn't), gone after
    ['"Link copied" still showing at 1.9 s, gone after 2 s', 'none', 'ok', {}, [wait(1900, '1.9 seconds'), wait(200, 'past two seconds')]],
    ['with navigator.share', 'ok', 'ok', { title: 'Example TPG' }, []],
    ['backing out of the share sheet', 'abort', 'ok', {}, []],
    ['share refused: copied instead', 'refused', 'ok', {}, []],
    ['share failing with a non-error: copied instead', 'thrown string', 'ok', {}, []],
    ['a refused copy', 'none', 'refused', {}, []],
    [
      'a link, a title, a label and a class',
      'ok',
      'ok',
      { url: 'https://example.invalid/board/spring-cup', title: 'Spring Cup', label: 'Send the board', class: 'w-full' },
      [],
    ],
    ['a link and a label, copying', 'none', 'ok', { url: 'https://example.invalid/board/spring-cup', label: 'Copy the board link' }, []],
  ] as const)
    add({
      id: `ShareLinkButton: ${label}`,
      view: withServices((log) => {
        browser(log, share, clipboard);
        return <k.ShareLinkButton {...props} />;
      }),
      steps: [{ name: 'click it', act: () => click($('button')) }, ...steps],
    });

  // ─── Avatar, the badges, the tag, Stat and FormatChip ───

  add({ id: 'Avatar: a name, the default size', view: withServices(() => <k.Avatar name="Player A" id={ID.owner} />) });
  add({ id: 'Avatar: one word, a size and a class', view: withServices(() => <k.Avatar name="player-b" id={ID.member} size={52} class="ring-2" />) });
  add({ id: 'Avatar: a blank name, a small size', view: withServices(() => <k.Avatar name="   " id="id-x" size={24} />) });
  add({ id: 'LiveBadge: the default', view: withServices(() => <k.LiveBadge />) });
  add({ id: 'LiveBadge: a label and a class', view: withServices(() => <k.LiveBadge label="Round 4 live" class="ml-2" />) });
  add({
    id: 'SoonBadge: with and without a class',
    view: withServices(() => (
      <>
        <k.SoonBadge />
        <k.SoonBadge class="ml-2" />
      </>
    )),
  });
  for (const status of ['submitted', 'missing', 'none'] as const)
    add({ id: `SubmissionTag: ${status}`, view: withServices(() => <k.SubmissionTag status={status} />) });
  add({
    id: 'Stat: a number, a string, an element; FormatChip',
    view: withServices(() => (
      <>
        <k.Stat value={12} label="Rounds" />
        <k.Stat value="player-a" label="Leader" />
        <k.Stat value={<em>soon</em>} label="Next" />
        <k.Stat value={0} label="Players" />
        <k.FormatChip label="Gauntlet" />
      </>
    )),
  });

  // ─── OverviewCard and GameCard ───

  add({
    id: 'OverviewCard: an internal link with meta, a badge and a footer',
    view: withServices(() => (
      <k.OverviewCard
        href="/games/worldcup"
        accent="#e11d48"
        title="World Cup"
        format="Forecast"
        meta="48 teams"
        badge={<span class="badge">new</span>}
        strip={<div class="strip">strip</div>}
        footer={<div class="footer">footer</div>}
      />
    )),
    steps: [{ name: 'follow it', act: () => click($('a')) }, where],
  });
  for (const href of ['https://example.invalid/board/open-cup', 'HTTP://example.invalid/board', 'example.invalid/board'])
    add({
      id: `OverviewCard: ${JSON.stringify(href)}`,
      view: withServices(() => <k.OverviewCard href={href} accent="#3b82f6" title="Open Cup" format="Standard" strip={<div class="strip">strip</div>} />),
    });
  add({
    id: 'GameCard: a game with a live round',
    view: withServices(() => <k.GameCard game={GAME} seasons={2} rounds={14} active={LIVE} players={37} season={2} />),
    steps: [{ name: 'follow it', act: () => click($('a')) }, where],
  });
  add({ id: 'GameCard: no live round, the defaults', view: withServices(() => <k.GameCard game={GAME} seasons={1} rounds={6} active={null} />) });
  add({
    id: 'GameCard: a region label, an accent and a format',
    view: withServices(() => (
      <k.GameCard
        game={{ ...GAME, id: 9, name: 'States TPG', admDivisionName: 'State' }}
        seasons={3}
        rounds={30}
        active={null}
        players={12}
        accent="#06b6d4"
        format="Gauntlet"
      />
    )),
  });
  add({
    id: 'GameCard: submitted, no live round',
    view: withServices(() => <k.GameCard game={GAME} seasons={2} rounds={14} active={null} players={37} submission="submitted" />),
  });
  add({
    id: 'GameCard: not submitted, a live round in a state',
    view: withServices(() => (
      <k.GameCard game={GAME} seasons={2} rounds={14} active={round(5, 'US-OR', { ongoing: true, endTs: null })} players={0} submission="missing" season={0} />
    )),
  });
  add({
    id: 'GameCard: no submission status and no live round (no badge)',
    view: withServices(() => <k.GameCard game={GAME} seasons={2} rounds={14} active={null} submission="none" />),
  });
  add({
    id: 'GameCard: no submission status, a live round without a country',
    view: withServices(() => <k.GameCard game={GAME} seasons={2} rounds={14} active={round(6, null, { ongoing: true })} submission="none" />),
  });

  // ─── SeasonCard ───

  const winner = { name: 'Player A', discordId: ID.owner, points: 842.4 };
  add({
    id: 'SeasonCard: a finished season and its winner',
    view: withServices(() => <k.SeasonCard href="/games/7/seasons/1" season={1} rounds={12} active={false} winner={winner} />),
    steps: [{ name: 'follow it', act: () => click($('a')) }, where],
  });
  add({
    id: 'SeasonCard: live, who is in the lead',
    view: withServices(() => <k.SeasonCard href="/games/7/seasons/2" season={2} rounds={4} active winner={winner} accent="#a855f7" />),
  });
  add({
    id: 'SeasonCard: still computing',
    view: withServices(() => <k.SeasonCard href="/games/7/seasons/2" season={2} rounds={4} active winner={undefined} />),
  });
  add({
    id: 'SeasonCard: no submissions yet',
    view: withServices(() => <k.SeasonCard href="/games/7/seasons/3" season={3} rounds={0} active={false} winner={null} accent="#22c55e" />),
  });
  add({
    id: 'SeasonCard: an estimate, live',
    view: withServices(() => <k.SeasonCard href="/games/7/seasons/2" season={2} rounds={4} active winner={{ ...winner, points: 395.5 }} estimate />),
  });
  {
    let set: (w: typeof winner | null | undefined) => void = () => {};
    add({
      id: 'SeasonCard: the winner arriving',
      view: withServices(() => {
        const [w, setW] = createSignal<typeof winner | null | undefined>(undefined);
        set = setW;
        return <k.SeasonCard href="/games/7/seasons/1" season={1} rounds={12} active={false} winner={w()} estimate />;
      }),
      steps: [
        { name: 'none', act: () => set(null) },
        { name: 'a winner', act: () => set(winner) },
      ],
    });
  }

  // ─── PreGamePanel ───

  for (const n of [0, 3, 6, 9]) add({ id: `PreGamePanel: ${n} signed up`, view: withServices(() => <k.PreGamePanel roster={roster(n)} />) });

  // ─── StandingsTable and useCountUp ───

  const still = (view: (log: Log) => JSX.Element) => (log: Log) => {
    reducedMotion();
    return view(log);
  };
  add({ id: 'StandingsTable: a podium and the rest (reduced motion)', view: withServices(still(() => <k.StandingsTable standings={STANDINGS} />)) });
  add({ id: 'StandingsTable: no podium', view: withServices(still(() => <k.StandingsTable standings={STANDINGS} showPodium={false} />)) });
  add({ id: 'StandingsTable: an estimate', view: withServices(still(() => <k.StandingsTable standings={STANDINGS.slice(0, 4)} estimate />)) });
  add({ id: 'StandingsTable: two players (a podium needs three)', view: withServices(still(() => <k.StandingsTable standings={STANDINGS.slice(0, 2)} />)) });
  add({
    id: 'StandingsTable: two players, no podium',
    view: withServices(still(() => <k.StandingsTable standings={STANDINGS.slice(0, 2)} showPodium={false} />)),
  });
  add({
    id: 'StandingsTable: ties, and a podium place without a medal',
    view: withServices(
      still(() => (
        <k.StandingsTable
          standings={[
            standing('Player A', ID.owner, 1, 612),
            standing('player-b', ID.member, 1, 612),
            standing('Player C', ID.outsider, 4, 471),
            standing('player-d', ID.admin, 4, 471),
          ]}
        />
      )),
    ),
  });
  add({
    id: 'StandingsTable: everyone on zero',
    view: withServices(still(() => <k.StandingsTable standings={STANDINGS.map((s) => ({ ...s, totalPoints: 0 }))} showPodium={false} />)),
  });
  add({ id: 'StandingsTable: many rows (the animation delay capped)', view: withServices(still(() => <k.StandingsTable standings={MANY_STANDINGS} />)) });
  add({ id: 'StandingsTable: no standings', view: withServices(still(() => <k.StandingsTable standings={[]} />)) });
  {
    let f: { run(ts: number): void } | null = null;
    add({
      id: 'StandingsTable: counting up',
      view: withServices((log) => {
        f = frames(log);
        return <k.StandingsTable standings={STANDINGS.slice(0, 4)} estimate />;
      }),
      steps: [frameAt(() => f!, 1000), frameAt(() => f!, 1225), frameAt(() => f!, 1450), frameAt(() => f!, 1900), frameAt(() => f!, 2000)],
    });
  }
  add({
    id: 'StandingsTable: a row links to the player',
    view: withServices(still(() => <k.StandingsTable standings={STANDINGS} />)),
    steps: [{ name: 'follow the fourth', act: () => click($$('a')[3]) }, where],
  });

  /** A probe for useCountUp: its value, printed as it is. */
  const countUp = (target: () => number, durationMs?: number) => {
    const v = durationMs === undefined ? k.useCountUp(target) : k.useCountUp(target, durationMs);
    return <output>{String(v())}</output>;
  };
  {
    let f: { run(ts: number): void } | null = null;
    add({
      id: 'useCountUp: frame by frame, eased',
      view: withServices((log) => {
        f = frames(log);
        return countUp(() => 360);
      }),
      steps: [1000, 1225, 1450, 1675, 1900, 2500].map((ts) => frameAt(() => f!, ts)),
    });
  }
  {
    let f: { run(ts: number): void } | null = null;
    add({
      id: 'useCountUp: a duration',
      view: withServices((log) => {
        f = frames(log);
        return countUp(() => 360, 400);
      }),
      steps: [1000, 1100, 1200, 1400].map((ts) => frameAt(() => f!, ts)),
    });
  }
  {
    let f: { run(ts: number): void } | null = null;
    let set: (n: number) => void = () => {};
    add({
      id: 'useCountUp: a new target starts again from zero',
      view: withServices((log) => {
        f = frames(log);
        const [t, setT] = createSignal(360);
        set = setT;
        return countUp(t);
      }),
      steps: [
        frameAt(() => f!, 1000),
        frameAt(() => f!, 1450),
        { name: 'the target becomes 125', act: () => set(125) },
        frameAt(() => f!, 3000),
        frameAt(() => f!, 3450),
        { name: 'the target becomes 0', act: () => set(0) },
        frameAt(() => f!, 4000),
      ],
    });
  }
  {
    let f: { run(ts: number): void } | null = null;
    add({
      id: 'useCountUp: unmounting mid-way cancels its frame',
      view: withServices((log) => {
        f = frames(log);
        return countUp(() => 360);
      }),
      steps: [frameAt(() => f!, 1000), frameAt(() => f!, 1450)],
    });
  }
  // A count that snaps asks for no frame, so it has none to cancel when it unmounts.
  add({
    id: 'useCountUp: zero snaps',
    view: withServices((log) => {
      frames(log);
      return countUp(() => 0);
    }),
  });
  add({
    id: 'useCountUp: reduced motion snaps',
    view: withServices((log) => {
      frames(log);
      reducedMotion();
      return countUp(() => 360);
    }),
  });

  // ─── RoundSelector ───

  const ROUNDS = [round(1, 'FR'), round(2, 'IT'), round(3, 'US-OR', { ongoing: true }), LIVE, round(5, null, { ongoing: true, endTs: null })];
  const selector = (selected: number | 'all', log: Log) => (
    <k.RoundSelector rounds={ROUNDS} selected={selected} onSelect={(v: unknown) => log(`onSelect ${JSON.stringify(v)}`)} />
  );
  add({
    id: 'RoundSelector: all selected; a live round, a stale one and one without an end',
    view: withServices((log) => selector('all', log)),
    steps: [
      { name: 'click R2', act: () => click($$('button')[2]) },
      { name: 'click All', act: () => click(button('All')) },
    ],
  });
  add({ id: 'RoundSelector: a round selected', view: withServices((log) => selector(4, log)) });
  add({
    id: 'RoundSelector: the parent following the clicks',
    view: withServices((log) => {
      const [selected, setSelected] = createSignal<number | 'all'>('all');
      return (
        <k.RoundSelector
          rounds={ROUNDS.slice(0, 3)}
          selected={selected()}
          onSelect={(v: number | 'all') => {
            log(`onSelect ${JSON.stringify(v)}`);
            setSelected(v);
          }}
        />
      );
    }),
    steps: [
      { name: 'click R3', act: () => click($$('button')[3]) },
      { name: 'click R1', act: () => click($$('button')[1]) },
      { name: 'click All', act: () => click(button('All')) },
    ],
  });
  add({
    id: 'RoundSelector: no rounds',
    view: withServices((log) => <k.RoundSelector rounds={[]} selected="all" onSelect={(v: unknown) => log(`onSelect ${JSON.stringify(v)}`)} />),
  });

  // ─── RoundLeaderboard ───

  add({
    id: 'RoundLeaderboard: a scored round',
    view: withServices(() => <k.RoundLeaderboard field={FIELD} names={NAMES} />),
    steps: [{ name: 'follow the second', act: () => click($$('a')[1]) }, where],
  });
  add({
    id: 'RoundLeaderboard: live, with pending submissions',
    view: withServices(() => (
      <k.RoundLeaderboard
        field={[
          ...FIELD.slice(0, 2),
          submission(ID.host, 0, 1.25, 0, { pending: true, points: { distance: 0, ranking: 0, bonus: 0, total: 0 } }),
          submission(ID.spare, 0, 125, 0, { pending: true }),
        ]}
        names={NAMES}
        live
      />
    )),
  });
  add({ id: 'RoundLeaderboard: an estimate', view: withServices(() => <k.RoundLeaderboard field={FIELD} names={NAMES} estimate />) });
  add({ id: 'RoundLeaderboard: no names yet', view: withServices(() => <k.RoundLeaderboard field={FIELD.slice(0, 3)} names={undefined} />) });
  add({
    id: 'RoundLeaderboard: many rows (the animation delay capped)',
    view: withServices(() => (
      <k.RoundLeaderboard
        field={MANY_STANDINGS.map((s, i) => submission(s.discordId, i + 1, 10 + i * 40, 840 - i * 40))}
        names={new Map(MANY_STANDINGS.map((s) => [s.discordId, s.name]))}
      />
    )),
  });
  add({ id: 'RoundLeaderboard: an empty field', view: withServices(() => <k.RoundLeaderboard field={[]} names={NAMES} live />) });

  // ─── Hero ───

  add({ id: 'Hero: a title only', view: withServices(() => <k.Hero title="Games" />) });
  add({
    id: 'Hero: everything',
    view: withServices(() => (
      <k.Hero
        eyebrow="Season 2"
        title="Example TPG"
        subtitle={<span>Every round, every player.</span>}
        backHref="/games"
        right={<button type="button">Share</button>}
      >
        <div class="children">children</div>
      </k.Hero>
    )),
    steps: [{ name: 'Back', act: () => click(byText('a', 'Back')) }, where],
  });
  add({ id: 'Hero: a back label', view: withServices(() => <k.Hero title="player-b" backHref="/games/players" backLabel="All players" />) });

  // ─── Collapsible ───

  const collapsible = (props: Record<string, unknown>) => (
    <k.Collapsible header={<span class="header">Season 2</span>} {...props}>
      <div class="body">rounds</div>
    </k.Collapsible>
  );
  const toggle = { name: 'toggle', act: () => click($('button')) };
  add({ id: 'Collapsible: closed by default, nothing remembered', view: withServices(() => collapsible({})), steps: [toggle, toggle] });
  add({ id: 'Collapsible: open by default', view: withServices(() => collapsible({ defaultOpen: true })), steps: [toggle] });
  add({ id: 'Collapsible: remembering its state', view: withServices(() => collapsible({ storageKey: 'games:collapse:7' })), steps: [toggle, toggle, toggle] });
  add({
    id: 'Collapsible: remembered open',
    seed: { 'games:collapse:7': '1' },
    view: withServices(() => collapsible({ storageKey: 'games:collapse:7' })),
    steps: [toggle],
  });
  add({
    id: 'Collapsible: remembered closed, over an open default',
    seed: { 'games:collapse:7': '0' },
    view: withServices(() => collapsible({ storageKey: 'games:collapse:7', defaultOpen: true })),
    steps: [toggle],
  });
  add({
    id: 'Collapsible: a stored value that is not 1 or 0',
    seed: { 'games:collapse:7': 'true', 'games:collapse:8': '' },
    view: withServices(() => (
      <>
        {collapsible({ storageKey: 'games:collapse:7', defaultOpen: true })}
        {collapsible({ storageKey: 'games:collapse:8', defaultOpen: true })}
      </>
    )),
  });
  add({
    id: 'Collapsible: another key left alone',
    seed: { 'games:collapse:8': '1' },
    view: withServices(() => collapsible({ storageKey: 'games:collapse:7' })),
    steps: [toggle],
  });
  add({
    id: 'Collapsible: storage that throws',
    view: withServices((log) => {
      throwingStorage(log);
      return collapsible({ storageKey: 'games:collapse:7', defaultOpen: true });
    }),
    steps: [toggle, toggle],
  });
  add({ id: 'Collapsible: an accent and a class', view: withServices(() => collapsible({ accent: '#a855f7', class: 'mt-3' })), steps: [toggle] });

  return out;
}
