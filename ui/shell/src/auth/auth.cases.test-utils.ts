// The sign-in's equivalence cases: the sign-in, loaded fresh into a seeded page, then driven through
// the steps. A case logs,
// after loading and after every step:
//
// - what the step returned (or threw);
// - every fetch: its URL, the init's keys, method, headers, body, credentials and signal;
// - every Web Lock request, every timer set, cleared or fired (on a fake clock), every
//   AbortSignal.timeout, every location.assign, and every console line;
// - each tab's signals and what's derived from them (the server lookups included), and how often a
//   memo over each one re-ran;
// - localStorage and sessionStorage, byte for byte.
//
// The sign-in is started as installSite starts it, on a Worker site with the Worker below, the
// placeholder client id and AUTH_SERVERS.
//
// The goldens (__fixtures__/auth-goldens.json) hold the recorded logs; auth.equivalence.test.ts
// replays the cases and compares. The tabs share one localStorage and one sessionStorage (a browser
// keeps sessionStorage per tab; no case depends on it).

import type { TpgServer } from '@tpg-kit/base';
import type * as SolidJs from 'solid-js';
import { vi } from 'vitest';

/** The Worker, the client id (a placeholder, D18) and the page the cases run on. */
export const AUTH_WORKER = 'https://api.example.invalid';
export const AUTH_CLIENT_ID = 'test-client-id';
export const AUTH_ORIGIN = 'https://site.example.invalid';

/** The servers registry both run over: synthetic, in the real list's shape. */
export const AUTH_SERVERS: TpgServer[] = [
  { id: 'guild-a', label: 'SERVER-A', name: 'Server A', aliases: ['server-a-cord', 'sa'] },
  { id: 'guild-b', label: 'SERVER-B', aliases: [] },
  { id: 'guild-c', label: 'SERVER-C', name: 'Server C', aliases: ['third'] },
];

/** The sign-in's exports. */
export interface AuthApi {
  authState(): string;
  currentUser(): unknown;
  accessToken(): string | null;
  authError(): string | null;
  userGuilds(): unknown;
  needsGuildReconnect(): boolean;
  guildsFetchedAt(): number | null;
  guildsRefreshing(): boolean;
  isAuthenticated(): boolean;
  hasGuildData(): boolean;
  userGuildIds(): Set<string>;
  isInServer(labelOrId: string | null | undefined): boolean;
  memberServerLabel(labelOrId: string | null | undefined): string | undefined;
  myTpgServers(): unknown[];
  consumeReturnTo(): string | null;
  refreshGuilds(): Promise<unknown>;
  ensureGuilds(): Promise<unknown>;
  mockLogin(user: { discord_id: string; username: string; global_name: string | null; avatar: string | null }): void;
  login(returnTo?: string): Promise<void>;
  handleCallback(code: string, state: string): Promise<string>;
  logout(): void;
  ensureFreshToken(): Promise<string | null>;
  refreshAccessToken(rejectedToken?: string): Promise<boolean>;
}

/** A fresh tab: the module under test and the Solid copy it runs on (after vi.resetModules). */
export type LoadAuth = () => Promise<{ auth: AuthApi; solid: typeof SolidJs }>;

type Effect = 'signOutElsewhere' | 'renewElsewhere' | 'signInElsewhere';
export type Answer = { status: number; json?: unknown; text?: string; badJson?: true; effect?: Effect } | { network: true; effect?: Effect };
type Kind = 'token' | 'user' | 'guilds' | 'refresh';

export type Step =
  | { do: 'login'; returnTo?: string }
  | { do: 'callback'; code: string; state: string }
  | { do: 'ensureFreshToken' | 'refreshGuilds' | 'ensureGuilds' | 'logout' | 'consumeReturnTo' | 'mockLogin' }
  | { do: 'refresh'; rejected?: string }
  | { do: 'parallel'; calls: Step[] }
  | { do: 'advance'; ms: number }
  | { do: 'openTab' }
  | { do: 'tab'; index: number }
  | { do: 'storage'; tab: number; key: string | null }
  | { do: 'write'; what: Effect };

export interface AuthCase {
  name: string;
  /** localStorage before the first tab loads. */
  stored: Record<string, string>;
  /** sessionStorage before the first tab loads. */
  session?: Record<string, string>;
  /** Web Locks: there (default), missing from navigator, or no navigator at all. */
  locks?: 'fake' | 'none' | 'no-navigator';
  /** localStorage refuses every write (full), or works (default). */
  localStorage?: 'memory' | 'full';
  /** sessionStorage throws on every call, or works (default). */
  sessionStorage?: 'memory' | 'throws';
  /** The page's path and query when login() reads them. */
  location?: { pathname: string; search: string };
  /** What each endpoint answers, in order; past the end, a network failure. */
  answers: Partial<Record<Kind, Answer[]>>;
  steps: Step[];
}

// ─── Fixtures ───

/** The clock the cases start at. */
export const T0 = Date.UTC(2026, 9, 15, 12, 0, 0);
const MIN = 60_000;
const HOUR = 60 * MIN;
const WEEK_S = 604800;
const KEY = 'tpg_community_session';

const USER = { discord_id: '42', username: 'player-a', global_name: 'Player A', avatar: 'avatar-a' };
const GUILDS = [
  { id: 'guild-a', name: 'Server A', icon: null },
  { id: 'guild-x', name: 'Elsewhere', icon: 'icon-x' },
];

/** A persisted session whose token expires `inMs` after T0, its guilds fetched `guildsAgo` before. */
function session(inMs: number | null, extra: Record<string, unknown> = {}, guildsAgo: number | null = MIN): string {
  return JSON.stringify({
    token: 'a1',
    user: USER,
    refreshToken: 'r1',
    ...(inMs === null ? {} : { expiresAt: T0 + inMs }),
    ...(guildsAgo === null ? {} : { guilds: GUILDS, guildsFetchedAt: T0 - guildsAgo }),
    ...extra,
  });
}

const STORED: Record<string, string | null> = {
  none: null,
  fresh: session(WEEK_S * 1000),
  due: session(5 * MIN),
  expired: session(-MIN),
  soon: session(20 * MIN),
  legacy: JSON.stringify({ token: 'a1', user: USER }),
  staleGuilds: session(WEEK_S * 1000, {}, 7 * HOUR),
  guildsEdge: session(WEEK_S * 1000, {}, 6 * HOUR),
  noGuilds: session(WEEK_S * 1000, {}, null),
  noRefreshDue: JSON.stringify({ token: 'a1', user: USER, expiresAt: T0 + 5 * MIN, guilds: [], guildsFetchedAt: T0 }),
  noExpiry: session(null),
  notJson: 'not json',
  five: '5',
  nullJson: 'null',
  empty: '{}',
  array: '[]',
  str: '"str"',
  tokenOnly: '{"token":"a1"}',
};

const ok = (json: unknown, effect?: Effect): Answer => ({ status: 200, json, ...(effect ? { effect } : {}) });
const TOKEN_OK = ok({ access_token: 'acc-1', token_type: 'Bearer', expires_in: WEEK_S, refresh_token: 'ref-1', scope: 'identify guilds' });
const ANSWERS: Record<Kind, Record<string, Answer>> = {
  token: {
    ok: TOKEN_OK,
    legacy: ok({ access_token: 'acc-1', token_type: 'Bearer', scope: 'identify guilds' }),
    oauthError: { status: 400, json: { error: 'invalid_grant', error_description: 'Invalid "code" in request.' } },
    serverError: { status: 500, text: '' },
    unauthorized: { status: 401, text: 'nope' },
    network: { network: true },
    badJson: { status: 200, badJson: true },
    noToken: ok({ token_type: 'Bearer', expires_in: WEEK_S }),
  },
  user: {
    ok: ok({ id: '42', username: 'player-a', global_name: 'Player A', avatar: 'avatar-a' }),
    bare: ok({ id: '43', username: 'player-b' }),
    unauthorized: { status: 401, text: '' },
    serverError: { status: 500, json: { message: 'down' } },
    network: { network: true },
    badJson: { status: 200, badJson: true },
  },
  guilds: {
    ok: ok([...GUILDS.map((g) => ({ ...g, owner: false })), { id: 'guild-b', name: 'Server B', icon: null }]),
    empty: ok([]),
    unauthorized: { status: 401, json: { message: '401: Unauthorized' } },
    forbidden: { status: 403, text: '' },
    serverError: { status: 500, text: '' },
    network: { network: true },
    badJson: { status: 200, badJson: true },
  },
  refresh: {
    ok: ok({ access_token: 'a2', refresh_token: 'r2', expires_in: WEEK_S }),
    noRotate: ok({ access_token: 'a2', expires_in: WEEK_S }),
    noExpiry: ok({ access_token: 'a2', refresh_token: 'r2' }),
    rateLimited: { status: 429, json: { message: 'slow down' } },
    notConfigured: { status: 503, json: { error: 'not_configured' } },
    invalidClient: { status: 401, json: { error: 'invalid_client' } },
    invalidGrant: { status: 400, json: { error: 'invalid_grant' } },
    invalidRequest: { status: 400, json: { error: 'invalid_request' } },
    plain400: { status: 400, text: 'bad' },
    serverError: { status: 500, text: '' },
    network: { network: true },
    badJson: { status: 200, badJson: true },
    missingToken: ok({ refresh_token: 'r2' }),
    signedOutMeanwhile: ok({ access_token: 'a2', refresh_token: 'r2', expires_in: WEEK_S }, 'signOutElsewhere'),
    renewedMeanwhile: ok({ access_token: 'a2', refresh_token: 'r2', expires_in: WEEK_S }, 'renewElsewhere'),
    signedInMeanwhile: ok({ access_token: 'a2', refresh_token: 'r2', expires_in: WEEK_S }, 'signInElsewhere'),
    failedSignedOut: { status: 500, text: '', effect: 'signOutElsewhere' },
  },
};

const A = (kind: Kind, ...names: string[]): Answer[] => names.map((n) => ANSWERS[kind][n] as Answer);
const stored = (name: keyof typeof STORED): Record<string, string> => (STORED[name] === null ? {} : { [KEY]: STORED[name] as string });
const SIGN_IN: Step[] = [{ do: 'login' }, { do: 'callback', code: 'code-1', state: 'stashed' }];

// ─── The cases ───

/** mulberry32. */
function rng(seed: number): () => number {
  let s = seed;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const pick = <T>(r: () => number, xs: readonly T[]): T => xs[Math.floor(r() * xs.length)] as T;

export function authCases(): AuthCase[] {
  const cases: AuthCase[] = [];
  const add = (name: string, c: Omit<AuthCase, 'name'>) => cases.push({ name, ...c });

  // Loading: every kind of persisted session, and what start-up does with it.
  for (const name of Object.keys(STORED) as (keyof typeof STORED)[]) {
    add(`load ${name}`, {
      stored: stored(name),
      answers: { guilds: A('guilds', 'ok'), refresh: A('refresh', 'ok') },
      steps: [
        { do: 'advance', ms: 0 },
        { do: 'advance', ms: 10 * MIN },
      ],
    });
  }
  add('load stale guilds, the fetch fails', { stored: stored('staleGuilds'), answers: { guilds: A('guilds', 'serverError') }, steps: [] });
  add('load stale guilds, a token without the scope', { stored: stored('staleGuilds'), answers: { guilds: A('guilds', 'forbidden') }, steps: [] });
  add('load due, with stale guilds: renewed before the guild fetch', {
    stored: { [KEY]: session(5 * MIN, {}, 7 * HOUR) },
    answers: { guilds: A('guilds', 'ok'), refresh: A('refresh', 'ok') },
    steps: [],
  });
  add('load with the alias map, then sign out', {
    stored: { [KEY]: STORED.fresh as string, tpg_alias_map: '{"v":1}', other: 'x' },
    answers: {},
    steps: [{ do: 'logout' }, { do: 'logout' }],
  });

  // Sign-in: the redirect to Discord.
  add('login from the page you are on', {
    stored: {},
    location: { pathname: '/csv/mine', search: '?tab=2&x=%20y' },
    answers: {},
    steps: [{ do: 'login' }, { do: 'consumeReturnTo' }, { do: 'consumeReturnTo' }],
  });
  add('login with a return path', {
    stored: {},
    answers: {},
    steps: [{ do: 'login', returnTo: '/games/players/7?s=1#top' }, { do: 'login', returnTo: '' }, { do: 'consumeReturnTo' }],
  });
  add('login when sessionStorage throws', {
    stored: {},
    sessionStorage: 'throws',
    answers: {},
    steps: [{ do: 'login' }, { do: 'consumeReturnTo' }, { do: 'callback', code: 'c', state: 's' }],
  });
  add('login while signed in', { stored: stored('fresh'), answers: {}, steps: [{ do: 'login' }] });
  add('mockLogin on the Worker throws', { stored: {}, answers: {}, steps: [{ do: 'mockLogin' }] });

  // The callback: every branch.
  const callback = (name: string, answers: AuthCase['answers'], extra: Step[] = []) =>
    add(`callback ${name}`, { stored: {}, answers, steps: [...SIGN_IN, ...extra] });
  callback('success', { token: A('token', 'ok'), user: A('user', 'ok'), guilds: A('guilds', 'ok') }, [{ do: 'advance', ms: WEEK_S * 1000 - 10 * MIN }]);
  callback('success, a session without refresh or expiry', { token: A('token', 'legacy'), user: A('user', 'bare'), guilds: A('guilds', 'empty') }, [
    { do: 'advance', ms: WEEK_S * 1000 },
  ]);
  callback('success, guilds 401', { token: A('token', 'ok'), user: A('user', 'ok'), guilds: A('guilds', 'unauthorized', 'ok') }, [{ do: 'ensureGuilds' }]);
  callback('success, guilds 403', { token: A('token', 'ok'), user: A('user', 'ok'), guilds: A('guilds', 'forbidden') });
  callback('success, guilds 500', { token: A('token', 'ok'), user: A('user', 'ok'), guilds: A('guilds', 'serverError', 'ok') }, [{ do: 'ensureGuilds' }]);
  callback('success, guilds unreachable', { token: A('token', 'ok'), user: A('user', 'ok'), guilds: A('guilds', 'network') });
  callback('success, guilds bad JSON', { token: A('token', 'ok'), user: A('user', 'ok'), guilds: A('guilds', 'badJson') });
  callback('an OAuth error from the token endpoint', { token: A('token', 'oauthError') });
  callback('token exchange 500', { token: A('token', 'serverError') });
  callback('token exchange 401', { token: A('token', 'unauthorized') });
  callback('token exchange unreachable', { token: A('token', 'network') });
  callback('token exchange bad JSON', { token: A('token', 'badJson') });
  callback('no access token', { token: A('token', 'noToken') });
  callback('/users/@me 401', { token: A('token', 'ok'), user: A('user', 'unauthorized') });
  callback('/users/@me 500', { token: A('token', 'ok'), user: A('user', 'serverError') });
  callback('/users/@me unreachable', { token: A('token', 'ok'), user: A('user', 'network') });
  callback('/users/@me bad JSON', { token: A('token', 'ok'), user: A('user', 'badJson') });
  add('callback with a state that does not match', {
    stored: {},
    answers: {},
    steps: [{ do: 'login' }, { do: 'callback', code: 'code-1', state: 'forged' }, { do: 'callback', code: 'code-1', state: 'stashed' }],
  });
  add('callback with nothing stashed', { stored: {}, answers: {}, steps: [{ do: 'callback', code: 'code-1', state: 'any' }] });
  add('callback with only a state stashed', {
    stored: {},
    session: { tpg_pkce_state: 'st' },
    answers: {},
    steps: [{ do: 'callback', code: 'code-1', state: 'st' }],
  });
  add('callback twice', {
    stored: {},
    answers: { token: A('token', 'ok'), user: A('user', 'ok'), guilds: A('guilds', 'ok') },
    steps: [...SIGN_IN, { do: 'callback', code: 'code-1', state: 'stashed' }],
  });
  add('callback over a session', {
    stored: stored('due'),
    answers: { token: A('token', 'ok'), user: A('user', 'bare'), guilds: A('guilds', 'ok') },
    steps: [...SIGN_IN, { do: 'advance', ms: 0 }],
  });
  add('callback when localStorage is full', {
    stored: {},
    localStorage: 'full',
    answers: { token: A('token', 'ok'), user: A('user', 'ok'), guilds: A('guilds', 'ok') },
    steps: [...SIGN_IN, { do: 'ensureFreshToken' }, { do: 'logout' }],
  });

  // The refresh: every branch.
  const refresh = (name: string, from: keyof typeof STORED, answers: Answer[], steps: Step[]) =>
    add(`refresh ${name}`, { stored: stored(from), answers: { refresh: answers, guilds: A('guilds', 'ok') }, steps });
  refresh('due: renewed', 'due', A('refresh', 'ok'), [{ do: 'ensureFreshToken' }, { do: 'ensureFreshToken' }]);
  refresh('not due', 'fresh', [], [{ do: 'ensureFreshToken' }, { do: 'refresh' }]);
  refresh('no refresh token, expired', 'noRefreshDue', [], [{ do: 'ensureFreshToken' }, { do: 'refresh' }]);
  refresh('adopted: a 401 on a token another tab replaced', 'fresh', [], [{ do: 'refresh', rejected: 'a0' }]);
  refresh('a 401 on the current token', 'fresh', A('refresh', 'ok'), [{ do: 'refresh', rejected: 'a1' }]);
  refresh('deduped', 'due', A('refresh', 'ok', 'ok'), [{ do: 'parallel', calls: [{ do: 'refresh' }, { do: 'refresh' }, { do: 'ensureFreshToken' }] }]);
  refresh('rate-limited', 'due', A('refresh', 'rateLimited', 'ok'), [{ do: 'refresh' }, { do: 'advance', ms: MIN - 1 }, { do: 'advance', ms: 1 }]);
  refresh('network error', 'due', A('refresh', 'network', 'ok'), [{ do: 'ensureFreshToken' }, { do: 'advance', ms: MIN }]);
  refresh('non-400s', 'due', A('refresh', 'invalidClient', 'notConfigured', 'serverError', 'ok'), [
    { do: 'refresh' },
    { do: 'advance', ms: MIN },
    { do: 'advance', ms: 2 * MIN },
    { do: 'advance', ms: 4 * MIN },
  ]);
  refresh('a 400 that is not invalid_grant', 'due', A('refresh', 'invalidRequest', 'plain400'), [{ do: 'refresh' }, { do: 'advance', ms: MIN }]);
  // invalid_grant signs out only on a 400 (community-auth.ts, doRefresh): with another status
  // it's kept and retried. Inline answers, so the seeded runs' answer pools below are unchanged.
  const grantWith = (status: number): Answer => ({ status, json: { error: 'invalid_grant' } });
  refresh('invalid_grant with a 401 is kept and retried', 'due', [grantWith(401), ...A('refresh', 'ok')], [{ do: 'refresh' }, { do: 'advance', ms: MIN }]);
  refresh(
    'invalid_grant with a 403 is kept and retried',
    'due',
    [grantWith(403), grantWith(403)],
    [{ do: 'ensureFreshToken' }, { do: 'advance', ms: MIN }, { do: 'ensureFreshToken' }],
  );
  refresh('bad JSON', 'due', A('refresh', 'badJson'), [{ do: 'refresh' }]);
  refresh('missing token', 'due', A('refresh', 'missingToken'), [{ do: 'refresh' }]);
  refresh('invalid_grant signs out', 'due', A('refresh', 'invalidGrant'), [{ do: 'ensureFreshToken' }, { do: 'advance', ms: 30 * MIN }, { do: 'refresh' }]);
  refresh('invalid_grant when expired', 'expired', A('refresh', 'invalidGrant'), [{ do: 'advance', ms: 0 }, { do: 'ensureFreshToken' }]);
  refresh('signed out meanwhile', 'due', A('refresh', 'signedOutMeanwhile'), [{ do: 'refresh' }, { do: 'ensureFreshToken' }]);
  refresh('signed in again meanwhile', 'due', A('refresh', 'signedInMeanwhile'), [{ do: 'refresh' }]);
  refresh('renewed meanwhile', 'due', A('refresh', 'renewedMeanwhile'), [{ do: 'refresh' }]);
  refresh('failed, signed out meanwhile', 'due', A('refresh', 'failedSignedOut'), [{ do: 'refresh' }, { do: 'advance', ms: MIN }]);
  refresh('without rotation', 'due', A('refresh', 'noRotate'), [{ do: 'refresh' }]);
  refresh('without expiry', 'due', A('refresh', 'noExpiry'), [{ do: 'refresh' }, { do: 'ensureFreshToken' }]);
  refresh('no refresh token, a 401', 'legacy', [], [{ do: 'refresh', rejected: 'a1' }]);
  refresh('no refresh token, not renewed elsewhere', 'noRefreshDue', [], [{ do: 'refresh' }]);
  refresh('with no session', 'none', [], [{ do: 'refresh' }, { do: 'ensureFreshToken' }]);
  refresh(
    'session gone without an event',
    'fresh',
    [],
    [
      { do: 'write', what: 'signOutElsewhere' },
      { do: 'refresh', rejected: 'a1' },
    ],
  );
  refresh('expired, renewal failing: no token', 'expired', A('refresh', 'notConfigured', 'notConfigured'), [{ do: 'ensureFreshToken' }]);
  refresh('inside the buffer, renewal failing: the old token', 'due', A('refresh', 'notConfigured'), [{ do: 'ensureFreshToken' }]);
  refresh('the proactive timer', 'soon', A('refresh', 'ok'), [
    { do: 'advance', ms: 10 * MIN - 1 },
    { do: 'advance', ms: 1 },
    { do: 'advance', ms: WEEK_S * 1000 },
  ]);
  add('refresh without Web Locks', {
    stored: stored('due'),
    locks: 'none',
    answers: { refresh: A('refresh', 'ok') },
    steps: [{ do: 'parallel', calls: [{ do: 'refresh' }, { do: 'ensureFreshToken' }] }],
  });
  add('refresh with no navigator', {
    stored: stored('due'),
    locks: 'no-navigator',
    answers: { refresh: A('refresh', 'network', 'ok') },
    steps: [{ do: 'refresh' }, { do: 'advance', ms: MIN }],
  });
  add('refresh when localStorage is full', {
    stored: stored('due'),
    localStorage: 'full',
    answers: { refresh: A('refresh', 'ok', 'ok') },
    steps: [{ do: 'refresh' }, { do: 'refresh' }],
  });

  // The whole backoff ladder: 1, 2, 4, 8, 16 minutes, then 30 (the cap) twice; a success resets it,
  // and so does signing out.
  const failures = A('refresh', 'network', 'notConfigured', 'rateLimited', 'serverError', 'network', 'invalidClient', 'badJson', 'missingToken');
  const ladder = [1, 2, 4, 8, 16, 30, 30].map((m): Step => ({ do: 'advance', ms: m * MIN }));
  add('the backoff ladder, reset by a success', {
    stored: stored('due'),
    answers: { refresh: [...failures, ...A('refresh', 'ok', 'network', 'network')] },
    steps: [{ do: 'refresh' }, ...ladder, { do: 'advance', ms: 30 * MIN }, { do: 'refresh', rejected: 'a2' }, { do: 'advance', ms: MIN }],
  });
  add('the backoff ladder, reset by signing out', {
    stored: stored('due'),
    answers: { refresh: A('refresh', 'network', 'network', 'network', 'network', 'network') },
    steps: [
      { do: 'refresh' },
      { do: 'advance', ms: MIN },
      { do: 'advance', ms: 2 * MIN },
      { do: 'logout' },
      { do: 'advance', ms: 30 * MIN },
      { do: 'write', what: 'renewElsewhere' },
      { do: 'refresh', rejected: 'a9' },
      { do: 'advance', ms: MIN },
    ],
  });

  // Two tabs.
  add('two tabs coming due together spend the refresh token once', {
    stored: stored('due'),
    answers: { refresh: A('refresh', 'ok', 'invalidGrant') },
    steps: [
      { do: 'openTab' },
      { do: 'parallel', calls: [{ do: 'tab', index: 0 }, { do: 'refresh' }, { do: 'tab', index: 1 }, { do: 'refresh' }] },
      { do: 'storage', tab: 1, key: KEY },
      { do: 'storage', tab: 0, key: KEY },
    ],
  });
  add('one tab, a refresh on top of one in flight', {
    stored: stored('due'),
    answers: { refresh: A('refresh', 'ok', 'ok') },
    steps: [{ do: 'parallel', calls: [{ do: 'refresh' }, { do: 'refresh', rejected: 'a1' }] }],
  });
  add('two tabs: a sign-in reaches the other', {
    stored: {},
    answers: { token: A('token', 'ok'), user: A('user', 'ok'), guilds: A('guilds', 'ok') },
    steps: [{ do: 'openTab' }, { do: 'tab', index: 0 }, ...SIGN_IN, { do: 'storage', tab: 1, key: KEY }, { do: 'tab', index: 1 }, { do: 'ensureFreshToken' }],
  });
  add('two tabs: a sign-out reaches the other', {
    stored: stored('fresh'),
    answers: {},
    steps: [{ do: 'openTab' }, { do: 'tab', index: 0 }, { do: 'logout' }, { do: 'storage', tab: 1, key: KEY }, { do: 'storage', tab: 1, key: KEY }],
  });
  add('two tabs: a renewal reaches the other, whose timer moves', {
    stored: stored('soon'),
    answers: { refresh: A('refresh', 'ok') },
    steps: [
      { do: 'openTab' },
      { do: 'tab', index: 0 },
      { do: 'refresh', rejected: 'a1' },
      { do: 'storage', tab: 1, key: KEY },
      { do: 'advance', ms: 10 * MIN },
    ],
  });
  add('two tabs: storage cleared, and another key', {
    stored: { [KEY]: STORED.fresh as string, tpg_alias_map: '{}' },
    answers: {},
    steps: [
      { do: 'openTab' },
      { do: 'write', what: 'signOutElsewhere' },
      { do: 'storage', tab: 0, key: 'tpg_settings' },
      { do: 'storage', tab: 0, key: null },
      { do: 'storage', tab: 1, key: null },
    ],
  });
  add('two tabs: a 401 in one after the other renewed', {
    stored: stored('fresh'),
    answers: { refresh: A('refresh', 'ok') },
    steps: [{ do: 'openTab' }, { do: 'tab', index: 0 }, { do: 'refresh', rejected: 'a1' }, { do: 'tab', index: 1 }, { do: 'refresh', rejected: 'a1' }],
  });
  add('two tabs: invalid_grant in one signs out both', {
    stored: stored('due'),
    answers: { refresh: A('refresh', 'invalidGrant') },
    steps: [{ do: 'openTab' }, { do: 'refresh' }, { do: 'storage', tab: 0, key: KEY }, { do: 'tab', index: 0 }, { do: 'ensureFreshToken' }],
  });

  // Guilds: the TTL, ensureGuilds and refreshGuilds.
  const guilds = (name: string, from: keyof typeof STORED, answers: AuthCase['answers'], steps: Step[]) =>
    add(`guilds ${name}`, { stored: stored(from), answers, steps });
  guilds('fresh: no fetch', 'fresh', {}, [{ do: 'ensureGuilds' }, { do: 'advance', ms: 6 * HOUR - MIN - 1 }, { do: 'ensureGuilds' }]);
  guilds('stale after the TTL', 'fresh', { guilds: A('guilds', 'ok', 'serverError') }, [
    { do: 'advance', ms: 6 * HOUR - MIN },
    { do: 'ensureGuilds' },
    { do: 'ensureGuilds' },
    { do: 'advance', ms: 6 * HOUR },
    { do: 'ensureGuilds' },
  ]);
  guilds('stale, the fetch fails: the old list', 'fresh', { guilds: A('guilds', 'network') }, [{ do: 'advance', ms: 7 * HOUR }, { do: 'ensureGuilds' }]);
  guilds('refreshGuilds signed out', 'none', {}, [{ do: 'refreshGuilds' }, { do: 'ensureGuilds' }]);
  guilds('refreshGuilds concurrent', 'fresh', { guilds: A('guilds', 'ok', 'empty') }, [
    { do: 'parallel', calls: [{ do: 'refreshGuilds' }, { do: 'refreshGuilds' }, { do: 'ensureGuilds' }] },
    { do: 'refreshGuilds' },
  ]);
  guilds('refreshGuilds 403, then fixed', 'fresh', { guilds: A('guilds', 'forbidden', 'ok') }, [{ do: 'refreshGuilds' }, { do: 'refreshGuilds' }]);
  guilds('refreshGuilds when due: renewed first', 'due', { refresh: A('refresh', 'ok'), guilds: A('guilds', 'ok') }, [{ do: 'refreshGuilds' }]);
  guilds('refreshGuilds when expired and not renewed', 'expired', { refresh: A('refresh', 'serverError') }, [{ do: 'refreshGuilds' }]);
  guilds('refreshGuilds with the session gone', 'fresh', { guilds: A('guilds', 'ok') }, [{ do: 'write', what: 'signOutElsewhere' }, { do: 'refreshGuilds' }]);
  guilds('none yet: ensureGuilds fetches', 'noGuilds', { guilds: A('guilds', 'serverError', 'ok') }, [{ do: 'ensureGuilds' }, { do: 'ensureGuilds' }]);
  guilds('legacy session at load', 'legacy', { guilds: A('guilds', 'unauthorized') }, [{ do: 'ensureGuilds' }]);

  // Seeded runs over everything above.
  const r = rng(4202);
  const storedNames = Object.keys(STORED) as (keyof typeof STORED)[];
  const pools: Record<Kind, string[]> = {
    token: Object.keys(ANSWERS.token),
    user: Object.keys(ANSWERS.user),
    guilds: Object.keys(ANSWERS.guilds),
    refresh: Object.keys(ANSWERS.refresh),
  };
  const STEPS: Step[] = [
    { do: 'login' },
    { do: 'login', returnTo: '/x?y=1' },
    { do: 'callback', code: 'code-r', state: 'stashed' },
    { do: 'callback', code: 'code-r', state: 'wrong' },
    { do: 'consumeReturnTo' },
    { do: 'ensureFreshToken' },
    { do: 'ensureFreshToken' },
    { do: 'refresh' },
    { do: 'refresh', rejected: 'a1' },
    { do: 'refresh', rejected: 'acc-1' },
    { do: 'refresh', rejected: 'a2' },
    { do: 'refreshGuilds' },
    { do: 'ensureGuilds' },
    { do: 'logout' },
    { do: 'parallel', calls: [{ do: 'refresh' }, { do: 'ensureFreshToken' }] },
    { do: 'parallel', calls: [{ do: 'ensureGuilds' }, { do: 'refresh', rejected: 'a1' }] },
    { do: 'advance', ms: 0 },
    { do: 'advance', ms: 1000 },
    { do: 'advance', ms: MIN },
    { do: 'advance', ms: 10 * MIN },
    { do: 'advance', ms: 7 * HOUR },
    { do: 'advance', ms: WEEK_S * 1000 },
    { do: 'openTab' },
    { do: 'tab', index: 0 },
    { do: 'tab', index: 1 },
    { do: 'storage', tab: 0, key: KEY },
    { do: 'storage', tab: 1, key: KEY },
    { do: 'storage', tab: 1, key: null },
    { do: 'write', what: 'signOutElsewhere' },
    { do: 'write', what: 'renewElsewhere' },
    { do: 'write', what: 'signInElsewhere' },
  ];
  for (let i = 0; i < 120; i++) {
    const from = pick(r, storedNames);
    const answers: AuthCase['answers'] = {};
    for (const kind of ['token', 'user', 'guilds', 'refresh'] as const)
      answers[kind] = Array.from({ length: Math.floor(r() * 5) }, () => ANSWERS[kind][pick(r, pools[kind])] as Answer);
    let tabs = 1;
    const steps: Step[] = [];
    for (let n = 3 + Math.floor(r() * 9); n > 0; n--) {
      const step = pick(r, STEPS);
      if (step.do === 'openTab') {
        if (tabs >= 2) continue;
        tabs++;
      }
      if ((step.do === 'tab' && step.index >= tabs) || (step.do === 'storage' && step.tab >= tabs)) continue;
      steps.push(step);
    }
    const k = r();
    add(`seeded ${i}`, {
      stored: stored(from),
      answers,
      steps,
      ...(k < 0.08 ? { locks: 'none' as const } : {}),
      ...(k > 0.95 ? { localStorage: 'full' as const } : {}),
    });
  }
  return cases;
}

// ─── Playing a case ───

type Globals = Record<string, unknown>;
const g = globalThis as Globals;
/** The page's globals a case replaces, and puts back as they were. */
const PAGE_GLOBALS = ['window', 'localStorage', 'sessionStorage', 'navigator', 'crypto', 'fetch'] as const;

const describeStep = (s: Step): string =>
  s.do === 'parallel'
    ? `parallel [${s.calls.map(describeStep).join(', ')}]`
    : `${s.do}${Object.entries(s)
        .filter(([k]) => k !== 'do')
        .map(([k, v]) => ` ${k}=${JSON.stringify(v)}`)
        .join('')}`;

function show(v: unknown): string {
  if (v instanceof Error) return `${v.name}: ${v.message}`;
  if (typeof v === 'string') return v;
  if (v === undefined) return 'undefined';
  if (v instanceof Set) return `Set${JSON.stringify([...v])}`;
  return JSON.stringify(v);
}

/** A Map-backed Storage. */
function storage(map: Map<string, string>, mode: 'memory' | 'full' | 'throws') {
  const refuse = () => {
    throw new Error(mode === 'full' ? 'QuotaExceededError' : 'SecurityError: blocked');
  };
  return {
    get length() {
      if (mode === 'throws') refuse();
      return map.size;
    },
    key: (i: number) => (mode === 'throws' ? refuse() : ([...map.keys()][i] ?? null)),
    getItem: (k: string) => (mode === 'throws' ? refuse() : map.has(k) ? (map.get(k) as string) : null),
    setItem: (k: string, v: string) => {
      if (mode !== 'memory') refuse();
      map.set(k, String(v));
    },
    removeItem: (k: string) => {
      if (mode === 'throws') refuse();
      map.delete(k);
    },
  };
}

/** Seeded bytes for crypto.getRandomValues, so the PKCE verifier and state are the same in both. */
function randomBytes(seed: number) {
  const r = rng(seed);
  return <T extends ArrayBufferView | null>(array: T): T => {
    const bytes = new Uint8Array(
      (array as unknown as Uint8Array).buffer,
      (array as unknown as Uint8Array).byteOffset,
      (array as unknown as Uint8Array).byteLength,
    );
    for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(r() * 256);
    return array;
  };
}

const KIND_OF: [string, Kind][] = [
  ['https://discord.com/api/oauth2/token', 'token'],
  ['https://discord.com/api/users/@me/guilds', 'guilds'],
  ['https://discord.com/api/users/@me', 'user'],
  [`${AUTH_WORKER}/auth/refresh`, 'refresh'],
];

/** Play one case on freshly loaded tabs and return its log. */
export async function playAuth(c: AuthCase, load: LoadAuth): Promise<string[]> {
  const log: string[] = [];
  const events: string[] = [];
  const local = new Map(Object.entries(c.stored));
  const sess = new Map(Object.entries(c.session ?? {}));
  const effect = (what: Effect) => {
    if (what === 'signOutElsewhere') local.delete(KEY);
    else if (what === 'renewElsewhere')
      local.set(
        KEY,
        JSON.stringify({ token: 'a9', user: USER, refreshToken: 'r9', expiresAt: Date.now() + WEEK_S * 1000, guilds: [], guildsFetchedAt: Date.now() }),
      );
    else
      local.set(
        KEY,
        JSON.stringify({ token: 'b1', user: { ...USER, discord_id: '43', username: 'player-b' }, refreshToken: 'rb', expiresAt: Date.now() + WEEK_S * 1000 }),
      );
  };

  const saved = PAGE_GLOBALS.map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const);
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  vi.setSystemTime(T0);
  const fakeClear = globalThis.clearTimeout;
  const timers = new Map<unknown, number>();
  let timerSeq = 0;
  globalThis.clearTimeout = ((id: unknown) => {
    if (timers.has(id)) events.push(`timer clear #${timers.get(id)}`);
    return fakeClear(id as never);
  }) as typeof clearTimeout;

  const listeners: { tab: number; fn: (e: { key: string | null }) => void }[] = [];
  let loadingTab = 0;
  const loc = c.location ?? { pathname: '/tracker', search: '' };
  g.window = {
    setTimeout: (fn: () => void, ms: number) => {
      const n = ++timerSeq;
      events.push(`timer set #${n} ${ms}`);
      const id = setTimeout(() => {
        events.push(`timer fired #${n}`);
        fn();
      }, ms);
      timers.set(id, n);
      return id;
    },
    addEventListener: (type: string, fn: (e: { key: string | null }) => void) => {
      events.push(`listen ${type} tab${loadingTab}`);
      if (type === 'storage') listeners.push({ tab: loadingTab, fn });
    },
    location: { origin: AUTH_ORIGIN, pathname: loc.pathname, search: loc.search, assign: (url: string) => void events.push(`assign ${url}`) },
  };
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, writable: true, value: storage(local, c.localStorage ?? 'memory') });
  Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, writable: true, value: storage(sess, c.sessionStorage ?? 'memory') });
  const tails = new Map<string, Promise<unknown>>();
  const locks = {
    request<T>(name: string, fn: () => Promise<T>): Promise<T> {
      events.push(`lock ${name}`);
      const run = (tails.get(name) ?? Promise.resolve()).then(fn);
      tails.set(
        name,
        run.catch(() => {}),
      );
      return run;
    },
  };
  if (c.locks === 'no-navigator') Object.defineProperty(globalThis, 'navigator', { configurable: true, writable: true, value: undefined });
  else Object.defineProperty(globalThis, 'navigator', { configurable: true, writable: true, value: c.locks === 'none' ? {} : { locks } });
  const realCrypto = globalThis.crypto;
  Object.defineProperty(globalThis, 'crypto', {
    configurable: true,
    writable: true,
    value: { getRandomValues: randomBytes(c.name.length * 7919 + 1), subtle: realCrypto.subtle },
  });

  const queues: Record<Kind, Answer[]> = {
    token: [...(c.answers.token ?? [])],
    user: [...(c.answers.user ?? [])],
    guilds: [...(c.answers.guilds ?? [])],
    refresh: [...(c.answers.refresh ?? [])],
  };
  let fetchSeq = 0;
  const fetchStub = async (url: string, init?: RequestInit) => {
    const n = ++fetchSeq;
    const body = init?.body;
    const shownBody =
      body === undefined
        ? 'none'
        : body instanceof URLSearchParams
          ? `URLSearchParams(${body.toString()})`
          : typeof body === 'string'
            ? body
            : `<${Object.prototype.toString.call(body)}>`;
    const signal = init?.signal ? (init.signal.aborted ? 'aborted' : 'live') : 'none';
    events.push(
      `fetch #${n} ${init?.method ?? '(no method)'} ${url} keys=${Object.keys(init ?? {}).join(',')} headers=${JSON.stringify(init?.headers ?? null)} body=${shownBody} credentials=${init?.credentials ?? 'none'} signal=${signal}`,
    );
    const kind = KIND_OF.find(([prefix]) => url === prefix)?.[1];
    const answer = kind ? queues[kind].shift() : undefined;
    if (answer?.effect) effect(answer.effect);
    if (!answer || 'network' in answer) throw new TypeError('Failed to fetch');
    const text = answer.badJson ? 'not json {' : answer.text !== undefined ? answer.text : answer.json === undefined ? '' : JSON.stringify(answer.json);
    return new Response(text, { status: answer.status, headers: { 'Content-Type': answer.text !== undefined ? 'text/plain' : 'application/json' } });
  };
  Object.defineProperty(globalThis, 'fetch', { configurable: true, writable: true, value: fetchStub });
  const realTimeout = AbortSignal.timeout;
  AbortSignal.timeout = (ms: number) => {
    events.push(`AbortSignal.timeout ${ms}`);
    return realTimeout.call(AbortSignal, ms);
  };
  const consoleSpies = (['log', 'info', 'warn', 'error'] as const).map((level) =>
    vi.spyOn(console, level).mockImplementation((...args: unknown[]) => void events.push(`console.${level} ${args.map(show).join(' ')}`)),
  );

  const tabs: { auth: AuthApi; runs: Record<string, number>; dispose: () => void }[] = [];
  const openTab = async () => {
    loadingTab = tabs.length;
    vi.resetModules();
    const { auth, solid } = await load();
    // Let the start-up's background work (a due renewal, the guild check) settle before the memos
    // are made: it starts once the install runs, so where it lands relative to a memo made right
    // away would be the loader's timing.
    await flush();
    const runs: Record<string, number> = {};
    const dispose = solid.createRoot((d) => {
      for (const name of [
        'authState',
        'currentUser',
        'accessToken',
        'authError',
        'userGuilds',
        'needsGuildReconnect',
        'guildsFetchedAt',
        'guildsRefreshing',
        'isAuthenticated',
        'myTpgServers',
      ] as const) {
        runs[name] = 0;
        const memo = solid.createMemo(() => {
          runs[name] = (runs[name] as number) + 1;
          return (auth[name] as () => unknown)();
        });
        memo();
      }
      return d;
    });
    tabs.push({ auth, runs, dispose });
  };
  const flush = async () => {
    for (let i = 0; i < 25; i++) await new Promise<void>((resolve) => setImmediate(resolve));
  };
  const LABELS = ['SERVER-A', 'server-a-cord', ' SA ', 'guild-b', 'SERVER-C', 'guild-x', '', null, undefined];
  const snapshot = (t: number) => {
    const a = (tabs[t] as (typeof tabs)[number]).auth;
    const state = {
      authState: a.authState(),
      currentUser: a.currentUser(),
      accessToken: a.accessToken(),
      authError: a.authError(),
      userGuilds: a.userGuilds(),
      needsGuildReconnect: a.needsGuildReconnect(),
      guildsFetchedAt: a.guildsFetchedAt(),
      guildsRefreshing: a.guildsRefreshing(),
      isAuthenticated: a.isAuthenticated(),
      hasGuildData: a.hasGuildData(),
      userGuildIds: [...a.userGuildIds()],
      isInServer: LABELS.map((l) => a.isInServer(l)),
      memberServerLabel: LABELS.map((l) => a.memberServerLabel(l) ?? null),
      myTpgServers: a.myTpgServers(),
    };
    return `  tab${t} ${JSON.stringify(state)} runs ${JSON.stringify((tabs[t] as (typeof tabs)[number]).runs)}`;
  };
  const record = (head: string) => {
    log.push(head, ...events.splice(0).map((e) => `  ${e}`));
    tabs.forEach((_, t) => log.push(snapshot(t)));
    log.push(`  local ${JSON.stringify([...local])}`, `  session ${JSON.stringify([...sess])}`);
  };

  let current = 0;
  const run = async (step: Step): Promise<string> => {
    const a = () => (tabs[current] as (typeof tabs)[number]).auth;
    switch (step.do) {
      case 'login':
        return show(await a().login(...(step.returnTo === undefined ? [] : [step.returnTo])));
      case 'callback':
        return show(await a().handleCallback(step.code, step.state === 'stashed' ? (sess.get('tpg_pkce_state') ?? 'none') : step.state));
      case 'ensureFreshToken':
        return show(await a().ensureFreshToken());
      case 'refresh':
        return show(await (step.rejected === undefined ? a().refreshAccessToken() : a().refreshAccessToken(step.rejected)));
      case 'refreshGuilds':
        return show(await a().refreshGuilds());
      case 'ensureGuilds':
        return show(await a().ensureGuilds());
      case 'logout':
        return show(a().logout());
      case 'consumeReturnTo':
        return show(a().consumeReturnTo());
      case 'mockLogin':
        return show(a().mockLogin({ discord_id: '42', username: 'player-a', global_name: null, avatar: null }));
      case 'parallel': {
        const started: Promise<string>[] = [];
        for (const call of step.calls) {
          if (call.do === 'tab') current = call.index;
          else started.push(run(call));
        }
        return (await Promise.all(started)).join(' | ');
      }
      case 'advance':
        await vi.advanceTimersByTimeAsync(step.ms);
        return 'advanced';
      case 'openTab':
        await openTab();
        current = tabs.length - 1;
        return `tab${current}`;
      case 'tab':
        current = step.index;
        return `tab${current}`;
      case 'storage':
        for (const l of listeners) if (l.tab === step.tab) l.fn({ key: step.key });
        return 'dispatched';
      case 'write':
        effect(step.what);
        return 'written';
    }
  };

  try {
    await openTab();
    await flush();
    record('load');
    for (const [i, step] of c.steps.entries()) {
      let result: string;
      try {
        result = await run(step);
      } catch (e) {
        result = `threw ${show(e)}`;
      }
      await flush();
      record(`#${i} ${describeStep(step)} -> ${result}`);
    }
    return log;
  } finally {
    for (const t of tabs) t.dispose();
    for (const spy of consoleSpies) spy.mockRestore();
    AbortSignal.timeout = realTimeout;
    globalThis.clearTimeout = fakeClear;
    vi.useRealTimers();
    for (const [name, descriptor] of saved) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else delete g[name];
    }
  }
}
