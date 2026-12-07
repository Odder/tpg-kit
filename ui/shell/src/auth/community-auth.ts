// Community Library auth store.
//
// Holds the Discord login session used to publish/manage a CSV. Follows the
// same pattern as src/stores/settings.ts: a Solid signal + localStorage
// persistence + thin getter functions.
//
// Two login paths coexist:
//
// 1. Real Discord OAuth (Authorization Code + PKCE, no client secret).
//    `login()` redirects to discord.com/api/oauth2/authorize with a
//    code_challenge stashed in sessionStorage; `handleCallback()` runs on
//    return, validates state, exchanges the code for a token directly from
//    the browser, and resolves the user via /users/@me.
//
// 2. `mockLogin()` — only available when the mock backend is active. Lets
//    us dev the entire SPA without a real Discord round-trip.
//
// The token + resolved user are persisted to localStorage so the user stays
// signed in across tabs and reloads (per the user's preference).
//
// Discord access tokens last 7 days, so we also persist the `refresh_token`
// and the token's expiry. `ensureFreshToken()` silently renews the access
// token before it expires (and `refreshAccessToken()` recovers from a
// server-side 401), so a signed-in user stays signed in until they sign out
// or Discord revokes the refresh token. Discord won't refresh without the
// client secret, so renewals go through the Worker, which holds it.
//
// This is the shell's `@tpg-kit/shell/auth` (D47). What it reads comes from the site at its install
// (`startAuth`, which also runs the start-up): the Discord client id, the
// servers registry, the API client whose `auth.refresh` sends the renewal, and whether the backend
// is the mock. On the mock (D40) this same code runs against the mock backend's world, and only
// Discord's side of it is the mock's (./mock-discord.ts).

import { flush } from 'solid-js';
import { cell } from '@tpg-kit/solid';
import { createServerRegistry, type DiscordGuild, type TpgServer } from '@tpg-kit/base';
import type { ApiClient, CommunitySessionUser } from '@tpg-kit/client';
import { type MockBackend, mockGuilds, mockSignIn, isMockCast } from './mock-discord';

// What the site gives the store (startAuth): the site's servers
// registry, the API client (the Worker's, or the mock's), and the mock backend once it has loaded.
type ServerRegistry = ReturnType<typeof createServerRegistry>;
let { resolveServer, servers: TPG_SERVERS }: ServerRegistry = createServerRegistry([]);
let isUsingMockBackend = false;
let api: ApiClient | null = null;
let mock: MockBackend | null = null;
// On the mock, settles once the mock backend has loaded (its own chunk) and the session is restored.
let mockReady: Promise<void> | null = null;

export type AuthState = 'idle' | 'authenticating' | 'authenticated' | 'error';

/**
 * How a sign-in's return ended (handleCallback's answer):
 * - `signed-in`: the session is kept;
 * - `denied`: Discord said no (a 4xx) to the code, or to the profile behind the token it gave;
 * - `state-mismatch`: the state isn't the one this tab's login() stashed;
 * - `failed`: anything else (no sign-in was started here, the network, a 5xx, an answer with no token, the mock).
 */
export type CallbackOutcome = 'signed-in' | 'denied' | 'state-mismatch' | 'failed';

interface PersistedSession {
  token: string;
  user: CommunitySessionUser;
  /** Discord refresh token, used to silently mint new access tokens.
   *  Absent on legacy sessions created before refresh support. */
  refreshToken?: string;
  /** Wall-clock ms when `token` expires. Absent on legacy sessions. */
  expiresAt?: number;
  /** The user's Discord servers (guilds), fetched at login with the `guilds`
   *  scope. Absent on sessions predating the scope — see `ensureGuilds()`. */
  guilds?: DiscordGuild[];
  /** Wall-clock ms when `guilds` was last fetched. Absent on sessions written
   *  before we tracked it — treated as stale, so they refresh once on load. */
  guildsFetchedAt?: number;
}

const STORAGE_KEY = 'tpg_community_session';
const PKCE_VERIFIER_KEY = 'tpg_pkce_verifier';
const PKCE_STATE_KEY = 'tpg_pkce_state';
const RETURN_TO_KEY = 'tpg_auth_return_to';

// How long before expiry we proactively refresh. Generous enough to absorb
// clock skew and cover a token that lapsed while the app was closed.
const REFRESH_BUFFER_MS = 10 * 60 * 1000;

// A refresh that failed for any reason but a dead refresh token (offline, a
// Discord outage, a rate limit, a Worker missing its secret) is retried on
// this backoff, so the session heals by itself once the cause goes away.
const RETRY_MIN_MS = 60 * 1000;
const RETRY_MAX_MS = 30 * 60 * 1000;

// Refreshes run one tab at a time under this Web Lock. Discord rotates the
// refresh token on every use, so two tabs spending the same one at once leave
// the slower with invalid_grant, which signs everyone out.
const REFRESH_LOCK = 'tpg-auth-refresh';
// Bounds how long a hung request can hold that lock over the other tabs.
const REFRESH_TIMEOUT_MS = 15 * 1000;

// How long a cached guild list stays trusted. Server membership changes rarely
// but it does change — without this, joining a TPG server would go unnoticed
// until the user signed out and back in.
const GUILDS_TTL_MS = 6 * 60 * 60 * 1000;

// Discord endpoints
const DISCORD_AUTHORIZE_URL = 'https://discord.com/api/oauth2/authorize';
const DISCORD_TOKEN_URL = 'https://discord.com/api/oauth2/token';
const DISCORD_USER_URL = 'https://discord.com/api/users/@me';
const DISCORD_GUILDS_URL = 'https://discord.com/api/users/@me/guilds';
// `guilds` lets us read the user's server list so features can scope to the
// servers they're in. Adding it changes the consent screen and invalidates the
// scope grant on existing sessions — see `ensureGuilds()` for the lazy upgrade.
const DISCORD_SCOPE = 'identify guilds';
// On the mock there's no Discord to sign in with: login() and handleCallback() fail with the
// words the sign-in gate puts on its Discord button there (RequireAuth.tsx).
const MOCK_NO_DISCORD = 'Disabled while the mock backend is active — use mock login';

// Public Discord client ID. Safe to expose — public clients use PKCE
// instead of a secret. The site's config gives it (site.backend.discordClientId, D18).
let DISCORD_CLIENT_ID = '';

// ──────────────────────────────────────────────────────────────────────────
// Persistence

function loadSession(): PersistedSession | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as PersistedSession;
  } catch {
    return null;
  }
}

function saveSession(session: PersistedSession | null): void {
  try {
    if (session) {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(session));
    } else {
      localStorage.removeItem(STORAGE_KEY);
    }
  } catch {}
}

// ──────────────────────────────────────────────────────────────────────────
// Reactive state

// The persisted session is read at the site install (startAuth). Until then the signals below are
// signed out; startAuth gives them the restored values.
//
// Each is a cell (@tpg-kit/solid's): the signal, for what renders it, and the same value plainly (…Now),
// for this store's own functions, which are called from effects and straight after a write, where
// the signal would be a flush behind.
let initial: PersistedSession | null = null;

const [authState, setAuthState, authStateNow] = cell<AuthState>('idle');
const [currentUser, setCurrentUser, currentUserNow] = cell<CommunitySessionUser | null>(null);
const [tokenSignal, setAccessToken, accessTokenNow] = cell<string | null>(null);
const [authError, setAuthError] = cell<string | null>(null);
// The user's Discord servers. `null` = we don't have them yet (never fetched, or
// a session predating the `guilds` scope); an array (possibly empty) = fetched.
const [userGuilds, setUserGuilds, userGuildsNow] = cell<DiscordGuild[] | null>(null);
// True when the current token wasn't granted the `guilds` scope, so guild-scoped
// features should nudge the user to reconnect Discord.
const [needsGuildReconnect, setNeedsGuildReconnect] = cell(false);
// When the guild list was last fetched, and whether a fetch is in flight — both
// for the "Your servers" panel in the user menu.
const [guildsFetchedAt, setGuildsFetchedAt, guildsFetchedAtNow] = cell<number | null>(null);
const [guildsRefreshing, setGuildsRefreshing] = cell(false);

/**
 * The access token. What reads it where Solid tracks follows it, as any signal; its answer is the token
 * as it is now, not as the page last showed it. Solid holds a write back while a request on screen
 * that reads it is asking again (docs/solid.md, "held"): through a sign-out the signal alone would go on
 * answering with the token that was just dropped, to every handler that sends it, until that request
 * came back.
 */
const accessToken = (): string | null => {
  tokenSignal();
  return accessTokenNow();
};

export { authState, currentUser, accessToken, authError, userGuilds, needsGuildReconnect, guildsFetchedAt, guildsRefreshing };

export const isAuthenticated = () => authState() === 'authenticated';
/**
 * Signed in or not, as it is now: for a function that asks from where Solid tracks nothing (a call
 * from a handler or an effect's second half), and straight after a sign-in, where the signal is a
 * flush behind. A view reads isAuthenticated().
 */
export const isAuthenticatedNow = () => authStateNow() === 'authenticated';

// ──────────────────────────────────────────────────────────────────────────
// Server (guild) membership

/** Whether we actually have the user's guild list (vs. never-fetched/no-scope). */
export const hasGuildData = () => userGuilds() !== null;

/** The set of guild ids the user belongs to (empty when we have no data). */
export function userGuildIds(): Set<string> {
  return new Set((userGuilds() ?? []).map((g) => g.id));
}

/**
 * Is the signed-in user in the given server? Accepts a free-text label ("CG") or
 * a raw guild id, resolved via the TPG server registry. False when the server is
 * unknown, the user isn't in it, or we have no guild data (callers that want to
 * "show everything until we know" should gate on `hasGuildData()` first).
 */
export function isInServer(labelOrId: string | null | undefined): boolean {
  const server = resolveServer(labelOrId);
  return server ? userGuildIds().has(server.id) : false;
}

/**
 * The canonical label of a server you're a member of; undefined for any other
 * value (a server you're not in, an unknown one, or nothing). Membership is a
 * permission, not a preference: this is the gate for showing a server or
 * writing it onto anything you publish.
 */
export function memberServerLabel(labelOrId: string | null | undefined): string | undefined {
  const server = resolveServer(labelOrId);
  return server && userGuildIds().has(server.id) ? server.label : undefined;
}

/** The known TPG servers the signed-in user belongs to. */
export function myTpgServers(): TpgServer[] {
  const ids = userGuildIds();
  return TPG_SERVERS.filter((s) => ids.has(s.id));
}

// ──────────────────────────────────────────────────────────────────────────
// PKCE helpers

function base64UrlEncode(bytes: Uint8Array): string {
  let str = '';
  for (let i = 0; i < bytes.length; i++) str += String.fromCharCode(bytes[i]);
  return btoa(str).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function randomBase64Url(byteLength: number): string {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return base64UrlEncode(bytes);
}

async function sha256Base64Url(text: string): Promise<string> {
  const data = new TextEncoder().encode(text);
  const hash = await crypto.subtle.digest('SHA-256', data);
  return base64UrlEncode(new Uint8Array(hash));
}

/** Compute the redirect URI for the current origin. Must EXACTLY match the
 *  URI registered in the Discord developer portal. */
function getRedirectUri(): string {
  return `${window.location.origin}/auth/callback`;
}

/** Pop the path stashed by `login()` — where the user was when they started
 *  signing in. sessionStorage so it survives the Discord round-trip but not
 *  an unrelated later visit. */
export function consumeReturnTo(): string | null {
  try {
    const v = sessionStorage.getItem(RETURN_TO_KEY);
    sessionStorage.removeItem(RETURN_TO_KEY);
    return v;
  } catch {
    return null;
  }
}

// ──────────────────────────────────────────────────────────────────────────
// Guild (server) fetch

type GuildFetch =
  | { ok: true; guilds: DiscordGuild[] }
  /** `scopeMissing` = a definitive 401/403 (token lacks the `guilds` scope), as
   *  opposed to a transient network/parse failure that a later retry can fix. */
  | { ok: false; scopeMissing: boolean };

/** Fetch + trim the user's Discord servers with a valid access token. */
async function fetchGuilds(token: string): Promise<GuildFetch> {
  // The mock: the servers the token's user is in, in the mock backend's world.
  if (mock) return mockGuilds(mock, token);
  let res: Response;
  try {
    res = await fetch(DISCORD_GUILDS_URL, {
      headers: { Authorization: `Bearer ${token}` },
      credentials: 'omit',
    });
  } catch {
    return { ok: false, scopeMissing: false };
  }
  if (res.ok) {
    try {
      const data = (await res.json()) as Array<{ id: string; name: string; icon: string | null }>;
      return { ok: true, guilds: data.map((g) => ({ id: g.id, name: g.name, icon: g.icon ?? null })) };
    } catch {
      return { ok: false, scopeMissing: false };
    }
  }
  return { ok: false, scopeMissing: res.status === 401 || res.status === 403 };
}

/** De-dupes concurrent guild fetches (several surfaces may ask at once). */
let inFlightGuilds: Promise<DiscordGuild[] | null> | null = null;

/**
 * Fetch the user's Discord servers and persist them. Flags
 * `needsGuildReconnect` when the current token wasn't granted the `guilds`
 * scope, so a guild-scoped surface can prompt a reconnect. Returns the guilds,
 * or null if unavailable. Concurrent calls share one round-trip.
 */
export async function refreshGuilds(): Promise<DiscordGuild[] | null> {
  if (inFlightGuilds) return inFlightGuilds;
  inFlightGuilds = doRefreshGuilds();
  try {
    return await inFlightGuilds;
  } finally {
    inFlightGuilds = null;
  }
}

async function doRefreshGuilds(): Promise<DiscordGuild[] | null> {
  if (authStateNow() !== 'authenticated') return null;
  setGuildsRefreshing(true);
  try {
    const token = await ensureFreshToken();
    if (!token) return null;
    const res = await fetchGuilds(token);
    if (res.ok) {
      const fetchedAt = Date.now();
      const session = loadSession();
      if (session) saveSession({ ...session, guilds: res.guilds, guildsFetchedAt: fetchedAt });
      setUserGuilds(res.guilds);
      setGuildsFetchedAt(fetchedAt);
      setNeedsGuildReconnect(false);
      return res.guilds;
    }
    if (res.scopeMissing) setNeedsGuildReconnect(true);
    return null;
  } finally {
    setGuildsRefreshing(false);
  }
}

/**
 * Make sure we have a usable guild list: fetches when we have none (a session
 * predating the `guilds` scope, or a login-time fetch that failed) or when the
 * cached one has gone stale. Cheap to call from anywhere that needs membership.
 */
export async function ensureGuilds(): Promise<DiscordGuild[] | null> {
  const have = userGuildsNow();
  const fetchedAt = guildsFetchedAtNow();
  const fresh = have !== null && fetchedAt !== null && Date.now() - fetchedAt < GUILDS_TTL_MS;
  if (fresh) return have;
  const refreshed = await refreshGuilds();
  // A failed refresh shouldn't blank out membership we already know about.
  return refreshed ?? have;
}

// ──────────────────────────────────────────────────────────────────────────
// Mock-login (dev-only path that bypasses Discord)

export function mockLogin(user: CommunitySessionUser): void {
  if (!isUsingMockBackend) {
    throw new Error('mockLogin() can only be used with the mock backend');
  }
  // The mock (D47): the sign-in is the mock backend's (control.signIn, registering a new account
  // first), and the rest is the real session's, as handleCallback keeps it after Discord's answers:
  // the user's servers in the mock's world, the session with its refresh token and expiry, and the
  // proactive timer. Until the mock has loaded (its own chunk), the sign-in waits for it.
  if (!mock) {
    void mockReady?.then(() => {
      if (mock) signInOnMock(mock, user);
    });
    return;
  }
  signInOnMock(mock, user);
}

/** Sign in on the mock backend, and keep the session as a Discord sign-in does (handleCallback). */
function signInOnMock(backend: MockBackend, who: CommunitySessionUser): void {
  const { token, refreshToken, user, expiresIn } = mockSignIn(backend, who);
  const guildRes = mockGuilds(backend, token);
  const guilds = guildRes.ok ? guildRes.guilds : undefined;
  const guildsFetchedAt = guilds ? Date.now() : undefined;
  saveSession({ token, user, guilds, guildsFetchedAt, refreshToken, expiresAt: Date.now() + expiresIn * 1000 });
  setAccessToken(token);
  setCurrentUser(user);
  setUserGuilds(guilds ?? null);
  setGuildsFetchedAt(guildsFetchedAt ?? null);
  setNeedsGuildReconnect(!guildRes.ok && guildRes.scopeMissing);
  setAuthState('authenticated');
  setAuthError(null);
  scheduleProactiveRefresh();
}

// ──────────────────────────────────────────────────────────────────────────
// Real Discord OAuth flow

/**
 * Start a Discord login. Generates a fresh PKCE verifier + state, stashes
 * them in sessionStorage, and redirects the browser to Discord's
 * authorization page. The user is sent back to /auth/callback?code=...&state=...
 * once they approve, where `handleCallback()` finishes the dance and the
 * AuthCallback page navigates back to `returnTo` (defaults to wherever the
 * user was when they clicked sign-in).
 */
export async function login(returnTo?: string): Promise<void> {
  setAuthState('authenticating');
  setAuthError(null);
  try {
    // The mock has no Discord to send you to: its sign-in is mockLogin (the mock login form).
    if (isUsingMockBackend) throw new Error(MOCK_NO_DISCORD);
    try {
      sessionStorage.setItem(RETURN_TO_KEY, returnTo ?? window.location.pathname + window.location.search);
    } catch {}
    // 32 random bytes → 43-character base64url string. Well within
    // Discord's PKCE accepted range (43–128 chars).
    const verifier = randomBase64Url(32);
    const challenge = await sha256Base64Url(verifier);
    const state = randomBase64Url(16);

    sessionStorage.setItem(PKCE_VERIFIER_KEY, verifier);
    sessionStorage.setItem(PKCE_STATE_KEY, state);

    const params = new URLSearchParams({
      client_id: DISCORD_CLIENT_ID,
      response_type: 'code',
      redirect_uri: getRedirectUri(),
      scope: DISCORD_SCOPE,
      state,
      code_challenge: challenge,
      code_challenge_method: 'S256',
      // `prompt=none` would skip the consent screen on repeat visits but
      // means a logged-out Discord user gets a confusing error. Default
      // (no prompt) is friendlier.
    });

    window.location.assign(`${DISCORD_AUTHORIZE_URL}?${params.toString()}`);
  } catch (err) {
    setAuthState('error');
    setAuthError(err instanceof Error ? err.message : String(err));
  }
}

/**
 * Finish the OAuth dance after Discord redirects back to /auth/callback. The
 * caller (AuthCallback.tsx) is responsible for cleaning the `?code=&state=`
 * from the URL bar afterwards via history.replaceState.
 *
 * It answers with how it ended. The caller goes by that, not by authState(): the signal shows the
 * sign-in a flush later, and later still while something on screen holds it.
 */
export async function handleCallback(code: string, state: string): Promise<CallbackOutcome> {
  setAuthState('authenticating');
  setAuthError(null);
  // What the catch answers with: set where a throw means something more exact.
  let outcome: Exclude<CallbackOutcome, 'signed-in'> = 'failed';
  try {
    const expectedState = sessionStorage.getItem(PKCE_STATE_KEY);
    const verifier = sessionStorage.getItem(PKCE_VERIFIER_KEY);
    sessionStorage.removeItem(PKCE_STATE_KEY);
    sessionStorage.removeItem(PKCE_VERIFIER_KEY);

    if (!expectedState || !verifier) {
      throw new Error('Login session expired. Please try logging in again.');
    }
    if (state !== expectedState) {
      outcome = 'state-mismatch';
      throw new Error('Login state mismatch — possible CSRF. Please try again.');
    }
    if (isUsingMockBackend) throw new Error(MOCK_NO_DISCORD);

    // Exchange the auth code for an access token. Public client + PKCE,
    // so no client secret is sent. If Discord ever tightens browser CORS on
    // this endpoint we'll proxy through the Worker — see Phase 3 plan.
    const tokenBody = new URLSearchParams({
      client_id: DISCORD_CLIENT_ID,
      grant_type: 'authorization_code',
      code,
      redirect_uri: getRedirectUri(),
      code_verifier: verifier,
    });

    const tokenRes = await fetch(DISCORD_TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: tokenBody,
      credentials: 'omit',
    });

    if (!tokenRes.ok) {
      if (saidNo(tokenRes)) outcome = 'denied';
      const text = await tokenRes.text().catch(() => '');
      throw new Error(`Discord token exchange failed (${tokenRes.status})${text ? `: ${text}` : ''}`);
    }

    const tokenData = (await tokenRes.json()) as {
      access_token: string;
      token_type: string;
      expires_in: number;
      refresh_token?: string;
      scope: string;
    };

    const token = tokenData.access_token;
    if (!token) {
      throw new Error('Discord did not return an access token.');
    }

    // Fetch the user profile so we have a display name to greet them with.
    const userRes = await fetch(DISCORD_USER_URL, {
      headers: { Authorization: `Bearer ${token}` },
      credentials: 'omit',
    });
    if (!userRes.ok) {
      if (saidNo(userRes)) outcome = 'denied';
      throw new Error(`Failed to fetch Discord user (${userRes.status})`);
    }
    const userData = (await userRes.json()) as {
      id: string;
      username: string;
      global_name: string | null;
      avatar: string | null;
    };

    const user: CommunitySessionUser = {
      discord_id: userData.id,
      username: userData.username,
      global_name: userData.global_name ?? null,
      avatar: userData.avatar ?? null,
    };

    // Pull the user's server list now that we've been granted the `guilds`
    // scope. Non-fatal: a hiccup here shouldn't block sign-in — `ensureGuilds()`
    // will pick it up later.
    const guildRes = await fetchGuilds(token);
    const guilds = guildRes.ok ? guildRes.guilds : undefined;

    const guildsFetchedAt = guilds ? Date.now() : undefined;

    saveSession({
      token,
      user,
      guilds,
      guildsFetchedAt,
      refreshToken: tokenData.refresh_token,
      expiresAt: typeof tokenData.expires_in === 'number' ? Date.now() + tokenData.expires_in * 1000 : undefined,
    });
    setAccessToken(token);
    setCurrentUser(user);
    setUserGuilds(guilds ?? null);
    setGuildsFetchedAt(guildsFetchedAt ?? null);
    setNeedsGuildReconnect(!guildRes.ok && guildRes.scopeMissing);
    setAuthState('authenticated');
    scheduleProactiveRefresh();
    return 'signed-in';
  } catch (err) {
    setAuthState('error');
    setAuthError(err instanceof Error ? err.message : String(err));
    return outcome;
  }
}

/** Discord answered, and the answer is a refusal (a 4xx), not a failure of its own (a 5xx). */
const saidNo = (res: Response) => res.status >= 400 && res.status < 500;

export function logout(): void {
  clearRefreshTimer();
  retryDelay = RETRY_MIN_MS;
  saveSession(null);
  setAccessToken(null);
  setCurrentUser(null);
  setUserGuilds(null);
  setGuildsFetchedAt(null);
  setNeedsGuildReconnect(false);
  setAuthState('idle');
  setAuthError(null);
  // Drop the cached alias map — it's auth-gated content (removed by key to avoid
  // an import cycle with stores/aliases; that store gates lookups on auth too).
  try {
    localStorage.removeItem('tpg_alias_map');
  } catch {}
}

// ──────────────────────────────────────────────────────────────────────────
// Silent token refresh
//
// Discord access tokens expire after 7 days, but the authorization-code grant
// also hands us a long-lived refresh token. We trade that refresh token for a
// fresh access token — proactively just before expiry, and reactively if the
// Worker ever rejects a token mid-flight — so the user never has to log in
// again unless they explicitly sign out or Discord revokes access.
//
// Every open tab runs this, against the one session in localStorage. Tabs take
// turns refreshing (a Web Lock), each re-reads the session once it has the
// lock, and a renewal one tab makes reaches the others through the `storage`
// event — so a refresh token is only ever spent once.

// Timer for the next refresh attempt. Module-level so logout can cancel it.
let refreshTimer: number | null = null;
// De-dupes concurrent refreshes: if a proactive timer and a reactive 401
// recovery fire at once, they share a single network round-trip.
let inFlightRefresh: Promise<boolean> | null = null;
// Wait before the next retry of a refresh that failed for now; doubles per
// failure up to RETRY_MAX_MS, back to the start once one succeeds.
let retryDelay = RETRY_MIN_MS;

/** Is this session's access token expired, or close enough to renew now? */
function isDue(session: PersistedSession): boolean {
  return typeof session.expiresAt === 'number' && Date.now() > session.expiresAt - REFRESH_BUFFER_MS;
}

/**
 * Return a valid access token, silently refreshing first if it's expired or
 * about to expire. Returns null if there's no session, or if the token has
 * expired and couldn't be renewed (the session is cleared only when the
 * refresh token is dead; otherwise a later attempt retries). Prefer this over
 * reading `accessToken()` directly for any authenticated request.
 */
export async function ensureFreshToken(): Promise<string | null> {
  // The mock: no token before its session is restored in the mock backend's world.
  if (mockReady) await mockReady;
  const session = loadSession();
  if (!session?.token) return null;
  if (!session.refreshToken || !isDue(session)) return session.token;

  await refreshAccessToken();
  // Read back rather than trust this tab's signal: the renewal may have been
  // another tab's. If it failed, a token still inside the buffer works; an
  // expired one would only earn a 401.
  const after = loadSession();
  if (!after?.token) return null;
  if (typeof after.expiresAt === 'number' && Date.now() >= after.expiresAt) return null;
  return after.token;
}

/**
 * Exchange the stored refresh token for a new access token. Returns true once
 * this tab holds a usable token, whether renewed here or by another tab while
 * this one waited for the lock. Pass the token the Worker just rejected, if
 * that's why you're calling, so a renewal elsewhere is recognised.
 *
 * Only Discord's `invalid_grant` (the refresh token is revoked or expired)
 * clears the session, so the UI falls back to the sign-in gate instead of
 * looping on a dead token. Any other failure keeps the session, returns false
 * and retries on a backoff. Concurrent calls share one in-flight request.
 */
export async function refreshAccessToken(rejectedToken?: string): Promise<boolean> {
  if (mockReady) await mockReady;
  if (inFlightRefresh) return inFlightRefresh;
  inFlightRefresh = withRefreshLock(() => doRefresh(rejectedToken));
  try {
    return await inFlightRefresh;
  } finally {
    inFlightRefresh = null;
  }
}

/** Run `fn` holding the cross-tab refresh lock (bare where Web Locks is missing). */
async function withRefreshLock<T>(fn: () => Promise<T>): Promise<T> {
  const locks = typeof navigator !== 'undefined' ? navigator.locks : undefined;
  return locks ? await locks.request(REFRESH_LOCK, fn) : fn();
}

async function doRefresh(rejectedToken?: string): Promise<boolean> {
  // Read under the lock: another tab may have renewed, or signed out, while
  // this one waited.
  const session = loadSession();
  if (!session) {
    if (currentUserNow()) logout();
    return false;
  }
  const renewedElsewhere = rejectedToken ? session.token !== rejectedToken : typeof session.expiresAt === 'number' && !isDue(session);
  if (renewedElsewhere) {
    adoptSession(session);
    return true;
  }

  const refreshToken = session.refreshToken;
  if (!refreshToken) {
    // No way to silently renew (a legacy session predating refresh support).
    // Clear it so the user gets a clean sign-in prompt rather than an endless
    // retry on an expired token.
    logout();
    return false;
  }

  let res: Response;
  try {
    // POST /auth/refresh on the Worker (the same request: @tpg-kit/client's auth.refresh).
    res = await (api ?? notStarted()).auth.refresh(refreshToken, AbortSignal.timeout(REFRESH_TIMEOUT_MS));
  } catch (e) {
    // Offline, or Discord/the Worker unreachable — keep the session.
    console.warn('[community-auth] token refresh network error:', e);
    scheduleRetry();
    return false;
  }

  if (!res.ok) {
    const error = await res.json().then(
      (body) => (body as { error?: unknown } | null)?.error,
      () => undefined,
    );
    if (res.status === 400 && error === 'invalid_grant') {
      // Discord says the refresh token is dead — re-login required.
      console.warn('[community-auth] refresh token rejected');
      logout();
    } else {
      // 429, 5xx, a Worker without its secret, …: none of these mean the
      // refresh token is bad, so keep it and try again later.
      console.warn('[community-auth] token refresh failed:', res.status, error);
      scheduleRetry();
    }
    return false;
  }

  let data: { access_token?: string; expires_in?: number; refresh_token?: string };
  try {
    data = await res.json();
  } catch {
    scheduleRetry();
    return false;
  }
  if (!data.access_token) {
    scheduleRetry();
    return false;
  }

  // Re-read before writing: the user may have signed out (or in again) in
  // another tab while the request was out. Don't resurrect that session.
  const latest = loadSession();
  if (!latest || latest.refreshToken !== refreshToken) return false;

  retryDelay = RETRY_MIN_MS;
  saveSession({
    ...latest,
    token: data.access_token,
    // Discord rotates refresh tokens; fall back to the old one if it didn't.
    refreshToken: data.refresh_token ?? refreshToken,
    expiresAt: typeof data.expires_in === 'number' ? Date.now() + data.expires_in * 1000 : undefined,
  });
  setAccessToken(data.access_token);
  setAuthState('authenticated');
  scheduleProactiveRefresh();
  return true;
}

/** Point this tab at a session another tab wrote (a renewal, a fresh sign-in). */
function adoptSession(session: PersistedSession): void {
  setAccessToken(session.token);
  setCurrentUser(session.user);
  setUserGuilds(session.guilds ?? null);
  setGuildsFetchedAt(session.guildsFetchedAt ?? null);
  setAuthState('authenticated');
  scheduleProactiveRefresh();
}

function clearRefreshTimer(): void {
  if (refreshTimer !== null) {
    clearTimeout(refreshTimer);
    refreshTimer = null;
  }
}

function armRefreshTimer(delay: number): void {
  clearRefreshTimer();
  refreshTimer = window.setTimeout(() => {
    refreshTimer = null;
    void refreshAccessToken();
  }, delay);
}

/**
 * (Re)arm a timer to refresh the access token shortly before it expires, so a
 * long-lived session is renewed in the background without any user action. If
 * the token is already within the buffer window the timer fires immediately.
 */
function scheduleProactiveRefresh(): void {
  clearRefreshTimer();
  const session = loadSession();
  if (!session?.refreshToken || typeof session.expiresAt !== 'number') return;

  // setTimeout caps at ~24.8 days; a 7-day Discord token is well within range.
  armRefreshTimer(Math.max(0, session.expiresAt - Date.now() - REFRESH_BUFFER_MS));
}

/** Try again later after a refresh that failed for a reason that may pass. */
function scheduleRetry(): void {
  armRefreshTimer(retryDelay);
  retryDelay = Math.min(retryDelay * 2, RETRY_MAX_MS);
}

// ──────────────────────────────────────────────────────────────────────────
// Start-up (D47): at the site install, with what the site gives it.

/** What the site install gives the store. */
export interface AuthStart {
  /** The site's servers registry (`@tpg-kit/base`'s createServerRegistry over `site.servers`). */
  registry: ServerRegistry;
  /** The site's API client: its `auth.refresh` sends the renewal. */
  api: ApiClient;
  /** The Discord OAuth app's client id (the Worker's site), or null on the mock. */
  discordClientId: string | null;
  /** On the mock, the mock backend as it loads (null if it couldn't); null on the Worker. */
  mock: Promise<MockBackend | null> | null;
}

/** Start the store, once, at the site install (installSite), with no owner: it writes the session's signals, which a component's body may not. */
export function startAuth(start: AuthStart): void {
  ({ resolveServer, servers: TPG_SERVERS } = start.registry);
  api = start.api;
  DISCORD_CLIENT_ID = start.discordClientId ?? '';
  isUsingMockBackend = start.mock !== null;

  if (start.mock) {
    // The mock's world lives in this page, so a persisted session is signed in again there once
    // the mock has loaded, if its user is in the mock's cast, and dropped otherwise.
    mockReady = start.mock.then((loaded) => {
      mock = loaded;
      if (loaded) restoreOnMock(loaded);
    });
  } else {
    restoreSession();
  }

  // Keep tabs in step: a renewal, sign-in or sign-out in another tab lands here.
  // Without it this tab would keep a superseded token in memory, and its own
  // timer would come due for a token that was already renewed.
  if (typeof window !== 'undefined') {
    window.addEventListener('storage', (e) => {
      if (e.key !== STORAGE_KEY && e.key !== null) return;
      const session = loadSession();
      if (session) adoptSession(session);
      else if (currentUserNow()) logout();
    });
  }

  // Bring a restored session's server list up to date in the background, so
  // guild-scoped surfaces have data without every page having to ask. Covers both
  // sessions predating the `guilds` scope (no list at all) and ones whose cached
  // list has aged out — someone who joins a TPG server sees it reflected on their
  // next visit rather than only after signing out and back in.
  if (initial && !isUsingMockBackend) void ensureGuilds();
}

/** The persisted session, read at start-up (its signals' first values). */
function restoreSession(): void {
  initial = loadSession();
  if (initial) {
    setAuthState('authenticated');
    setCurrentUser(initial?.user ?? null);
    setAccessToken(initial?.token ?? null);
    setUserGuilds(initial?.guilds ?? null);
    setGuildsFetchedAt(initial?.guildsFetchedAt ?? null);
    // The restored session is the signals' first values, not a change: flushed, so the guild check
    // below, the stores that start next and the first render all read it.
    flush();
  }

  // Arm proactive refresh on load for a restored session (fires immediately if
  // the token already lapsed while the app was closed).
  if (initial) scheduleProactiveRefresh();
}

/** The mock: sign the persisted session's user in again in the mock's world, if they're in its cast. */
function restoreOnMock(backend: MockBackend): void {
  const persisted = loadSession();
  if (!persisted) return;
  if (isMockCast(backend, persisted.user?.discord_id)) signInOnMock(backend, persisted.user);
  else logout();
}

/** The refresh request before the site install has given the store its API client. */
function notStarted(): never {
  throw new Error('@tpg-kit/shell/auth: no site is installed yet (installSite, which ShellApp calls).');
}
