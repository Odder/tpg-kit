// The mock's Discord (D47). On the mock backend (D40) the session code in ./community-auth.ts runs
// as it does with Discord, refresh included (POST /auth/refresh on the mock's fake Worker, whose
// fake Discord renews the token). Only the browser's own calls to Discord are replaced, by the
// mock's world:
//
// - the sign-in (the authorize page, the code exchange, /users/@me) is `control.signIn`, for a
//   cast member or an account registered first (one of the mock's seven synthetic ids);
// - /users/@me/guilds is the servers the token's user is in there, as Discord answers it: none
//   while Discord can't list servers (`control.discord({ guilds: 'unavailable' })`), a missing
//   scope for a token it doesn't know or a session without the `guilds` scope.
//
// The mock is its own entry (D39) and the shell loads it on demand (`loadMockBackend`), so a site
// on the Worker never loads it. (Its chunk is still built into a Worker site's dist/, never fetched:
// the backend is chosen at run time. Leaving it out needs the site to pass the loader.)
// Its URLs are the mock's own defaults (MOCK_URLS), passed to it explicitly so the shell's client
// and the mock agree.

import type { DiscordGuild } from '@tpg-kit/base';
import type { CommunitySessionUser } from '@tpg-kit/client';
import type * as ClientMock from '@tpg-kit/client/mock';

/** The mock backend, loaded: its entry, and the control over the world it runs. */
export interface MockBackend {
  module: typeof ClientMock;
  control: ClientMock.MockControl;
}

/** Where the mock's fakes answer: @tpg-kit/client/mock's MOCK_URLS (example.invalid, never a real host). */
export const MOCK_BACKEND_URLS = {
  origin: 'https://site.example.invalid',
  worker: 'https://api.example.invalid',
  bot: 'https://bot.example.invalid',
} as const;

/** What the mock's URLs are for a page at `origin`: its Worker, its bot, and the Challonge passthrough. */
export function mockBackendUrls(origin: string = pageOrigin()) {
  return { origin, worker: MOCK_BACKEND_URLS.worker, bot: MOCK_BACKEND_URLS.bot, challonge: `${origin}/challonge` };
}

/** The page's origin (createMockApi's own default): the location's, else the mock's. */
function pageOrigin(): string {
  return ((globalThis as { location?: { origin?: string } }).location?.origin ?? MOCK_BACKEND_URLS.origin).replace(/\/$/, '');
}

/**
 * Load the mock backend (its own chunk) and start its world, with the clock at real speed. Null
 * if it can't be loaded: the error is logged, and the mock's session stays signed out. Given the
 * site's trackers sheet, the mock's fake Google Sheets serves the mock's own trackers sheet at that
 * URL (else at the mock's own made-up sheet).
 */
export function loadMockBackend(urls = mockBackendUrls(), trackersSheet?: string): Promise<MockBackend | null> {
  return import('@tpg-kit/client/mock').then(
    (module) => {
      const { control } = module.createMockApi({
        origin: urls.origin,
        realTime: true,
        baseUrl: urls.worker,
        botUrl: urls.bot,
        challongeBase: urls.challonge,
        ...(trackersSheet ? { trackersSheetUrl: trackersSheet } : {}),
      });
      return { module, control };
    },
    (error: unknown) => {
      console.error('[shell] the mock backend failed to load:', error);
      return null;
    },
  );
}

/** The mock's world as the control reads it out (plain data). */
interface World {
  users: Record<string, ClientMock.MockUser>;
  tokens: Record<string, { userId: string; valid: boolean }>;
  discord: { guilds: 'ok' | 'unavailable' };
  servers: ClientMock.MockServer[];
}

const world = (backend: MockBackend) => backend.control.state() as unknown as World;

/** Is this Discord id one of the mock's cast? */
export function isMockCast(backend: MockBackend, discordId: string | null | undefined): boolean {
  return Object.values(backend.module.CAST).some((u) => u.id === discordId);
}

/**
 * The mock's sign-in: as `who` if the world has them (the cast, or an account registered earlier on
 * this page), else as a new account under their name (their id if it's a free synthetic one).
 * Returns the session as the code exchange and /users/@me would give it; Discord's tokens last
 * 604800 s, as the mock's renewals say.
 */
export function mockSignIn(backend: MockBackend, who: CommunitySessionUser) {
  const { control, module } = backend;
  let id = who.discord_id;
  if (!world(backend).users[id]) {
    const own = (module.MOCK_IDS as readonly string[]).includes(id) ? { id } : {};
    id = control.registerUser({ ...own, username: who.username, global_name: who.global_name }).id;
  }
  const token = control.signIn(id);
  const refreshToken = control.session()?.refreshToken ?? '';
  const u = world(backend).users[id] as ClientMock.MockUser;
  const user: CommunitySessionUser = { discord_id: u.id, username: u.username, global_name: u.global_name ?? null, avatar: u.avatar ?? null };
  return { token, refreshToken, user, expiresIn: 604800 };
}

/** /users/@me/guilds on the mock: what community-auth's fetchGuilds makes of Discord's answer. */
export function mockGuilds(backend: MockBackend, token: string): { ok: true; guilds: DiscordGuild[] } | { ok: false; scopeMissing: boolean } {
  const w = world(backend);
  // Discord can't list servers: a failure a later retry can fix, not a missing scope.
  if (w.discord.guilds === 'unavailable') return { ok: false, scopeMissing: false };
  const entry = w.tokens[token];
  const user = entry?.valid ? w.users[entry.userId] : undefined;
  // A token Discord doesn't take (401), or one without the `guilds` scope (403).
  if (!user || !user.guildsScope) return { ok: false, scopeMissing: true };
  const name = (id: string) => w.servers.find((s) => s.id === id)?.name ?? id;
  return { ok: true, guilds: user.guilds.map((id) => ({ id, name: name(id), icon: null })) };
}
