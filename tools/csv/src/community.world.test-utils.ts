// The stand-ins the community cases put in for the site (My CSV, the library and a community CSV's
// page): the pages read them through community.equivalence.test.tsx's vi.mocks
// (community.mocks.test-utils.ts). They read the running case's world, which
// community.install.test-utils.ts puts in place (the mock's control, the log).
//
// This module stays light: it imports nothing the tests mock, and nothing that does (the mock's
// world, which @tpg-kit/client's mock seeds from @tpg-kit/board and others, is the install's), so a mock
// factory can wait for it without waiting for itself.
//
// - The sign-in (@tpg-kit/shell/auth): the mock's session for a cast
//   member; its token is what ensureFreshToken hands out, a renewal is the mock's POST /auth/refresh,
//   a dead refresh token signs out. Every call is logged. The shell's client asks the same two
//   functions for its token (start.ts's session).
// - The alias map (@tpg-kit/shell/aliases): made-up spellings for the cast.
// - The tracker link's sync (syncSavedDataset) and the places' loader (areBoundariesLoaded): logged.
//
// The data is synthetic (D24, D60): the mock's cast (player-a …), its servers (SERVER-A …).
import type { CommunitySessionUser } from '@tpg-kit/client';
import { createSignal } from 'solid-js';
import type { MockControl } from '../../../packages/client/src/mock/control';
// By its file: the mock's three servers, a module that imports nothing.
import { MOCK_SERVERS } from '../../../packages/client/src/mock/servers';
import type { Log } from '../../../tooling/vitest/equiv.test-utils';

/** What the stand-ins read of the running case. */
export interface StandInWorld {
  log: Log;
  control: MockControl;
}

let current: StandInWorld | null = null;
/**
 * The running case's world (community.install.test-utils.ts sets it, and clears it at the end). A case
 * starts signed out: its sign-in is new signals, since the world is put in place while the case's view
 * is being set up, where Solid refuses a write.
 */
export function bindWorld(world: StandInWorld | null): void {
  current = world;
  if (world) [[user, setUser], [token, setToken], [guilds, setGuilds]] = signIn();
}

// ─── the sign-in (@tpg-kit/shell/auth) ───

/** The user, their token, and their servers (null without guild data). */
const signIn = () => [createSignal<CommunitySessionUser | null>(null), createSignal<string | null>(null), createSignal<string[] | null>(null)] as const;
let [[user, setUser], [token, setToken], [guilds, setGuilds]] = signIn();
const note = (line: string) => current?.log(`auth: ${line}`);

function signedOut(): void {
  setUser(null);
  setToken(null);
  setGuilds(null);
}

/** A cast member's session, as a sign-in leaves it: the user, the token, their servers (null: no `guilds` scope). */
export function adoptSession(who: CommunitySessionUser, sessionToken: string, servers: string[] | null): void {
  setUser(who);
  setToken(sessionToken);
  setGuilds(servers);
}

export const isAuthenticated = () => user() !== null;
export const currentUser = () => user();
export const accessToken = () => token();
export const authError = (): string | null => null;
export const hasGuildData = () => guilds() !== null;
export const userGuildIds = () => new Set(guilds() ?? []);
export function isInServer(labelOrId: string | null | undefined): boolean {
  const server = MOCK_SERVERS.find((s) => s.id === labelOrId || s.label === labelOrId);
  return !!server && (guilds() ?? []).includes(server.id);
}
export function myTpgServers() {
  const mine = guilds() ?? [];
  return MOCK_SERVERS.filter((s) => mine.includes(s.id)).map((s) => ({ id: s.id, label: s.label, name: s.name, aliases: [...s.aliases] }));
}
export async function ensureGuilds() {
  const mine = guilds();
  return mine ? mine.map((id) => ({ id, name: MOCK_SERVERS.find((s) => s.id === id)?.name ?? id, icon: null })) : null;
}
export async function login(returnTo?: string): Promise<void> {
  note(`login ${returnTo ?? '(back here)'}`);
}
export function mockLogin(): void {
  throw new Error("the test site is a Worker site: there's no mock login");
}
/** The session's token, as the shell hands it out (no renewal is due in the cases). */
export async function ensureFreshToken(): Promise<string | null> {
  const t = current?.control.session()?.token ?? null;
  note(`ensureFreshToken: ${t === null ? 'none' : 'the token'}`);
  return t;
}
/** A renewal after the Worker refused `rejected`: the mock's POST /auth/refresh; a dead refresh token signs out. */
export async function refreshAccessToken(rejected?: string): Promise<boolean> {
  const w = current;
  if (!w) return false;
  note('refreshAccessToken');
  const ok = await w.control.refresh(rejected ?? '');
  const session = w.control.session();
  if (session) setToken(session.token);
  else signedOut();
  note(`refreshed: ${ok}${session ? '' : ', signed out'}`);
  return ok;
}
export function logout(): void {
  note('logout');
  current?.control.signOut();
  signedOut();
}

// ─── the alias map (@tpg-kit/shell/aliases) ───

/** Other spellings of the cast's names: made up. */
const SPELLINGS: Record<string, string[]> = { 'player-a': ['Spotter'], 'player-b': ['Bravo'], 'player-f': ['Foxtrot', 'Map Maker'] };

export async function ensureAliasMap(): Promise<void> {
  current?.log('aliases: ensureAliasMap');
}
/** Every spelling of the person: the display name first, then the username and the other spellings. */
export function allNamesFor(displayName: string, username?: string | null): string[] {
  const out = [displayName];
  for (const n of [username, ...(username ? (SPELLINGS[username] ?? []) : [])]) {
    if (n && !out.some((o) => o.toLowerCase() === n.toLowerCase())) out.push(n);
  }
  return out;
}

// ─── the tracker link's sync and the places' loader ───

export async function syncSavedDataset(id: string): Promise<boolean> {
  current?.log(`syncSavedDataset ${id}`);
  return false;
}
export const areBoundariesLoaded = () => false;
