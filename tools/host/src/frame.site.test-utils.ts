// What the host's frame cases (frame.cases.test-utils.ts) give the pages from the site: the tests mock
// the shell's sign-in, aliases, the location identifier and the country list with these
// (frame.equivalence.test.tsx).
//
// - The sign-in: the case's user (site-cases.test-utils.ts, caseSite().user, which the frame's mount
//   makes a signal of the tab's Solid, so a sign-in or a sign-out re-renders the gate), their servers
//   the mock cast member's guilds, the servers the site's registry (the mock's).
// - The alias map: none (aliasMapReady false), as on a site that hasn't loaded one; ensureAliasMap
//   resolves at once. The location identifier: nothing to warm, no places.
// - The country list: three made-up square countries (user-assigned codes XA, XB, XC), handed to the
//   area module the way the real loader does (registerCountryAreas), so name lookups find them.
//
// The fixtures are synthetic (D24): the mock's cast and servers, made-up countries.
//
// It imports nothing at run time: the tests' vi.mock factories load it while the packages they mock
// (@tpg-kit/import, @tpg-kit/targets) are still loading, and anything that reached back into those
// (the mock client, the site cases' modules) would wait on itself. The case's site is read off
// globalThis, where site-cases.test-utils.ts keeps it.

import type { DiscordGuild, TpgServer } from '@tpg-kit/base';
import type { CountryArea } from '@tpg-kit/targets';
import type { CaseSite } from './site-cases.test-utils';

/** The case's site (site-cases.test-utils.ts's caseSite(), without importing it). */
export const caseSite = (): CaseSite => (globalThis as Record<string, unknown>).__tpgHostCaseSite as CaseSite;

/** The signed-in user's guild ids, as the mock's accounts hold them (none signed out). */
function guildIds(): string[] {
  const user = caseSite().user;
  if (!user) return [];
  let ids: string[] = [];
  caseSite().control.edit((state) => {
    ids = [...(state.users.get(user.discord_id)?.guilds ?? [])];
  });
  return ids;
}

// ── The sign-in (@tpg-kit/shell/auth) ──

export const isAuthenticated = (): boolean => !!caseSite().user;
export const currentUser = () => caseSite().user;
export const authError = (): string | null => null;
export const hasGuildData = (): boolean => !!caseSite().user;
export const ensureFreshToken = (): Promise<string | null> => caseSite().control.getToken();
export const login = async (_returnTo?: string): Promise<void> => {};
export function userGuildIds(): Set<string> {
  return new Set(guildIds());
}
export function isInServer(labelOrId: string | null | undefined): boolean {
  const server = caseSite().servers.resolveServer(labelOrId);
  return server ? guildIds().includes(server.id) : false;
}
export function memberServerLabel(labelOrId: string | null | undefined): string | undefined {
  const server = caseSite().servers.resolveServer(labelOrId);
  return server && guildIds().includes(server.id) ? server.label : undefined;
}
export function myTpgServers(): TpgServer[] {
  const ids = guildIds();
  return caseSite().servers.servers.filter((s: TpgServer) => ids.includes(s.id));
}
export async function ensureGuilds(): Promise<DiscordGuild[] | null> {
  if (!caseSite().user) return null;
  return guildIds().map((id) => ({ id, name: caseSite().servers.serverById(id)?.name ?? id, icon: null }));
}

// ── The alias map and the location identifier ──

export const aliasMapReady = (): boolean => false;
export const resolveHandle = (_name: string): string | null => null;
export const ensureAliasMap = async (): Promise<void> => {};
export const preloadBoundaries = (): void => {};
export const identifyLocationsBatch = async (): Promise<never[]> => [];

// ── The country list ──

function square(key: string, name: string, lng: number, lat: number, size: number): CountryArea {
  const ring = [
    [lng, lat],
    [lng + size, lat],
    [lng + size, lat + size],
    [lng, lat + size],
    [lng, lat],
  ];
  return {
    key,
    code: key,
    name,
    flag: '',
    feature: { type: 'Feature', properties: { name, code: key }, geometry: { type: 'Polygon', coordinates: [ring] } },
    bbox: [lng, lat, lng + size, lat + size],
    landKm2: Math.round(size * size * 12_000),
  };
}

/** The made-up country list, sorted by name as the real one is. */
export function syntheticCountries(): CountryArea[] {
  return [square('XA', 'Country A', 10, 40, 4), square('XB', 'Country B', 20, 45, 3), square('XC', 'Country C', -60, -20, 6)];
}

/** A loadCountryAreas over the made-up list, registering it with the area module as the real one does. */
export function countryLoader(register: (list: CountryArea[]) => void): () => Promise<CountryArea[]> {
  let list: CountryArea[] | null = null;
  return async () => {
    if (!list) {
      list = syntheticCountries();
      register(list);
    }
    return list;
  };
}
