// Dev-only mock login form. Pretend to be any Discord user without a real
// OAuth round-trip. Rendered by RequireAuth's sign-in gate and UserChip (dropdown)
// so both entry points share one code path when the mock backend is active.
//
// What it shows (D47):
// a picker of the mock's cast, plus "a new account" (a username and an optional display name; the
// mock gives it the next of its synthetic ids). The cast comes from the mock backend as it loads
// (siteMockBackend(), never a static import of @tpg-kit/client/mock, so a Worker site never loads
// it), and a sign-in waits for the mock before calling mockLogin, so a failure (the mock's ids all
// taken) shows here instead of being lost.

import type { CommunitySessionUser } from '@tpg-kit/client';
import type { MockUser } from '@tpg-kit/client/mock';
import { createMemo, createSignal, For, Loading, onSettled, Show } from 'solid-js';
import { siteMockBackend } from '../api/site-api';
import { mockLogin } from '../auth/community-auth';

interface MockLoginFormProps {
  /** Called after a successful mock login (e.g. to close a dropdown). */
  onLogin?: () => void;
}

/** A cast member: who they are in the mock's world (owner, member, outsider …) and their account. */
interface Member {
  role: string;
  user: MockUser;
}

const FAILED = "The mock backend couldn't load.";

const asSession = (u: MockUser): CommunitySessionUser => ({
  discord_id: u.id,
  username: u.username,
  global_name: u.global_name,
  avatar: u.avatar,
});

export function MockLoginForm(props: MockLoginFormProps) {
  // The mock's cast, once the mock has loaded (the <Loading> below waits for it); null where there's
  // no mock (a Worker site) or it couldn't load.
  const cast = createMemo((): Promise<Member[] | null> | null => {
    const loading = siteMockBackend();
    return loading ? loading.then((backend) => (backend ? Object.entries(backend.module.CAST).map(([role, user]) => ({ role, user })) : null)) : null;
  });
  const [username, setUsername] = createSignal('');
  const [globalName, setGlobalName] = createSignal('');
  const [error, setError] = createSignal<string | null>(null);

  const signIn = async (who: CommunitySessionUser) => {
    setError(null);
    // The mock signs in only once it has loaded: wait for it, so mockLogin runs on it here.
    const backend = await (siteMockBackend() ?? Promise.resolve(null));
    if (!backend) return setError(FAILED);
    try {
      mockLogin(who);
    } catch (e) {
      return setError(e instanceof Error ? e.message : String(e));
    }
    // Once the sign-in shows: the session's signals have it at Solid's next flush, and onLogin may read them.
    onSettled(() => {
      props.onLogin?.();
    });
  };

  const submitNew = (e: Event) => {
    e.preventDefault();
    const uname = username().trim();
    if (!uname) return;
    void signIn({ discord_id: '', username: uname, global_name: globalName().trim() || null, avatar: null });
  };

  return (
    <div class="p-4 rounded-lg border border-white/10 bg-bg-primary/50 space-y-3">
      <div class="text-xs text-text-muted">Mock login (dev only). Sign in as one of the mock's cast, or as a new account — no real auth happens.</div>
      <Loading fallback={<div class="text-xs text-text-muted">Loading the mock…</div>}>
        <Show when={cast()} fallback={<p class="text-xs text-accent-red">{FAILED}</p>}>
          {(members) => (
            <div class="space-y-1">
              <For each={members()}>
                {(m) => (
                  <button
                    type="button"
                    class="w-full flex items-center justify-between gap-2 px-3 py-2 rounded-md bg-bg-secondary border border-white/10 text-sm text-text-primary hover:border-accent-green/40 transition-colors"
                    onClick={() => void signIn(asSession(m.user))}
                  >
                    <span class="truncate">{m.user.global_name ?? m.user.username}</span>
                    <span class="text-[11px] text-text-muted flex-shrink-0">
                      {m.user.username} · {m.role}
                    </span>
                  </button>
                )}
              </For>
            </div>
          )}
        </Show>
      </Loading>
      <form class="pt-3 border-t border-white/10 space-y-2" onSubmit={submitNew}>
        <div class="text-[11px] font-medium text-text-secondary">A new account</div>
        <input
          type="text"
          placeholder="Username"
          class="w-full px-3 py-2 rounded-md bg-bg-secondary border border-white/10 text-sm text-text-primary placeholder-text-muted focus:outline-none focus:border-accent-green/40"
          value={username()}
          onInput={(e) => setUsername(e.currentTarget.value)}
          required
        />
        <input
          type="text"
          placeholder="Display name (optional)"
          class="w-full px-3 py-2 rounded-md bg-bg-secondary border border-white/10 text-sm text-text-primary placeholder-text-muted focus:outline-none focus:border-accent-green/40"
          value={globalName()}
          onInput={(e) => setGlobalName(e.currentTarget.value)}
        />
        <button
          type="submit"
          class="w-full px-4 py-2 rounded-md text-sm font-medium bg-accent-green/20 hover:bg-accent-green/30 text-accent-green border border-accent-green/30 transition-colors"
        >
          Sign in as a new account
        </button>
      </form>
      <Show when={error()}>
        <p class="text-xs text-accent-red">{error()}</p>
      </Show>
    </div>
  );
}
