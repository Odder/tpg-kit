// Discord's HTTP API, as a real Worker asks it (the contract subject runs the Worker on the mock's
// world, and the Worker's own requests come here through the network's `outbound`):
//   - GET  /api/users/@me         who a token is (apps/worker's lib/auth.ts);
//   - GET  /api/users/@me/guilds  which servers they're in (lib/guilds.ts);
//   - GET  /api/oauth2/@me        which app a token was issued to (lib/auth.ts);
//   - POST /api/oauth2/token      the refresh the Worker relays (routes/auth-refresh.ts).
// The answers come from the mock's accounts, by the same rules discord.ts gives the fake Worker:
// an unknown, expired or revoked token is a 401 everywhere; a session without the `guilds` scope is a
// 403 at /users/@me/guilds (which guilds.ts reads as a missing scope); Discord's server lists
// being down (`control.discord({ guilds: 'unavailable' })`) is a 503 there, and its token endpoint
// being unreachable (`tokens: 'unreachable'`) is a network failure.

import type { MockRandom } from './clock';
import { extractBearer, refreshGrant } from './discord';
import { json, type MockRequest } from './http';
import type { MockState, MockUser } from './state';

/** The Discord OAuth app the mock's tokens are issued to: the Worker's DISCORD_CLIENT_ID on the mock. */
export const MOCK_DISCORD_APP_ID = 'mock-discord-app';
/** The app a `foreignApp` token was issued to. */
const FOREIGN_APP_ID = 'another-discord-app';

/** A Discord route: its name (what a fault is keyed by, `discord GET /users/@me` …) and its answer. */
export interface DiscordRoute {
  id: string;
  run(): Response | Promise<Response>;
}

const unauthorized = () => json(401, { message: '401: Unauthorized', code: 0 });

/** The user a request's bearer token belongs to, or null (missing, expired or revoked). */
function userOf(state: MockState, request: MockRequest): { user: MockUser; foreignApp: boolean } | null {
  const token = extractBearer(request.headers);
  const entry = token ? state.tokens.get(token) : undefined;
  if (!entry?.valid) return null;
  const user = state.users.get(entry.userId);
  return user ? { user, foreignApp: entry.foreignApp } : null;
}

const profile = (u: MockUser) => ({ id: u.id, username: u.username, global_name: u.global_name, avatar: u.avatar });

/** The route for a request to https://discord.com, or null when it's none of the four. */
export function discordApi(state: MockState, random: MockRandom, request: MockRequest): DiscordRoute | null {
  const path = request.url.pathname;
  const { method } = request;
  if (method === 'GET' && path === '/api/users/@me') {
    return {
      id: 'discord GET /users/@me',
      run: () => {
        const me = userOf(state, request);
        return me ? json(200, profile(me.user)) : unauthorized();
      },
    };
  }
  if (method === 'GET' && path === '/api/users/@me/guilds') {
    return {
      id: 'discord GET /users/@me/guilds',
      run: () => {
        if (state.discord.guilds === 'unavailable') return json(503, { message: 'Service Unavailable', code: 0 });
        const me = userOf(state, request);
        if (!me) return unauthorized();
        if (!me.user.guildsScope) return json(403, { message: 'Missing Access', code: 50001 });
        const name = (id: string) => state.servers.find((s) => s.id === id)?.name ?? id;
        return json(
          200,
          me.user.guilds.map((id) => ({ id, name: name(id), icon: null, owner: false, permissions: '0' })),
        );
      },
    };
  }
  if (method === 'GET' && path === '/api/oauth2/@me') {
    return {
      id: 'discord GET /oauth2/@me',
      run: () => {
        const me = userOf(state, request);
        if (!me) return unauthorized();
        return json(200, {
          application: { id: me.foreignApp ? FOREIGN_APP_ID : MOCK_DISCORD_APP_ID, name: me.foreignApp ? 'Another app' : 'The mock site' },
          scopes: me.user.guildsScope ? ['identify', 'guilds'] : ['identify'],
          user: profile(me.user),
        });
      },
    };
  }
  if (method === 'POST' && path === '/api/oauth2/token') {
    return {
      id: 'discord POST /oauth2/token',
      run: () => {
        if (state.discord.tokens === 'unreachable') throw new TypeError('Failed to fetch');
        const form = new URLSearchParams(request.body ?? '');
        if (form.get('grant_type') !== 'refresh_token' || form.get('client_id') !== MOCK_DISCORD_APP_ID || !form.get('client_secret')) {
          return json(401, { error: 'invalid_client' });
        }
        return refreshGrant(state, random, form.get('refresh_token') ?? '');
      },
    };
  }
  return null;
}
