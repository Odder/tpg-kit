// The sign-in, as the stores' cases see it: the stores load this module in place of the session store
// (../auth/community-auth.ts), whose own behaviour is
// pinned by the sign-in's cases (auth/auth.cases.test-utils.ts). It has the exports the stores read,
// as signals on the side's own Solid (and, as the store has it, who is signed in plainly too, current
// as soon as a step signs in or out), and `control` for the steps. Signing out drops the cached
// alias map by key, as the real logout does (community-auth.ts).
import { createSignal } from 'solid-js';

export interface FakeUser {
  discord_id: string;
  username: string;
  global_name: string | null;
  avatar: string | null;
}

const [user, setUser] = createSignal<FakeUser | null>(null);
/** The server labels the user is in; null while there's no guild data. */
const [servers, setServers] = createSignal<string[] | null>(null);
/** The same user, plainly: what isAuthenticatedNow answers from. */
let userNow: FakeUser | null = null;
let token: string | null = null;
let tokenCalls = 0;

export const currentUser = user;
export const accessToken = () => (user() ? token : null);
export const isAuthenticated = () => user() !== null;
export const isAuthenticatedNow = () => userNow !== null;
export const hasGuildData = () => servers() !== null;
export function isInServer(labelOrId: string | null | undefined): boolean {
  if (!labelOrId) return false;
  return (servers() ?? []).includes(labelOrId);
}
export async function ensureFreshToken(): Promise<string | null> {
  tokenCalls++;
  return user() ? token : null;
}
export async function refreshAccessToken(): Promise<boolean> {
  return false;
}
/** The start (../auth/start.ts calls it): nothing to restore here. */
export function startAuth(): void {}

export const control = {
  signIn(u: FakeUser, serverLabels: string[] | null, t: string | null = 'token-a') {
    token = t;
    userNow = u;
    setUser(u);
    setServers(serverLabels);
  },
  setServers(serverLabels: string[] | null) {
    setServers(serverLabels);
  },
  signOut() {
    token = null;
    userNow = null;
    setUser(null);
    setServers(null);
    try {
      localStorage.removeItem('tpg_alias_map');
    } catch {}
  },
  tokenCalls: () => tokenCalls,
};
