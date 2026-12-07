// OAuth landing page. Discord redirects here (/auth/callback?code=&state=)
// after the user approves; we finish the PKCE dance and bounce back to
// wherever they started the login (stashed by login() in sessionStorage).
// Keeping this on a dedicated route means signing in works the same from any
// page of the site instead of being welded to /csv/mine.
//
// The shell's own route at exactly /auth/callback (D47). Its inputs are the shell's sign-in
// (../auth); with no page to return to it lands on the site's `auth.home` (else its home).

import { createSignal, onSettled, Show } from 'solid-js';
import { useNavigate } from '@solidjs/router';
import { authState, authError, handleCallback, consumeReturnTo, login } from '../auth/community-auth';
import { installedSite } from '../site';

export function AuthCallback() {
  const navigate = useNavigate();
  const site = installedSite();
  // Where to send the user after (or instead of) processing. Captured before
  // the exchange so an error screen's "Try again" can restart toward it.
  const [returnTo, setReturnTo] = createSignal('/');

  onSettled(() => {
    const url = new URL(window.location.href);
    const code = url.searchParams.get('code');
    const state = url.searchParams.get('state');
    const oauthError = url.searchParams.get('error');
    const dest = consumeReturnTo() ?? site.auth?.home ?? site.home;
    setReturnTo(dest);

    if (oauthError) {
      // User denied or Discord errored out. Nothing to exchange — head back.
      console.warn('[oauth] error:', oauthError, url.searchParams.get('error_description'));
      navigate(dest, { replace: true });
      return;
    }
    if (!code || !state) {
      // Direct visit with no OAuth params.
      navigate('/', { replace: true });
      return;
    }

    // Strip the params immediately so a reload during the exchange doesn't
    // double-process the one-time code. The exchange itself runs async.
    history.replaceState(null, '', url.pathname);
    // By the call's own answer, not by authState(): the signal shows a sign-in a flush later, and
    // later still while something on screen holds it. Anything but a sign-in stays here, on the
    // failure the page renders from the session's state.
    void handleCallback(code, state).then((outcome) => {
      if (outcome === 'signed-in') navigate(dest, { replace: true });
    });
  });

  return (
    <div class="h-full flex items-center justify-center px-4">
      <Show
        when={authState() === 'error'}
        fallback={
          <div class="flex flex-col items-center gap-3 text-text-secondary">
            <svg class="w-8 h-8 animate-spin text-[#5865F2]" fill="none" viewBox="0 0 24 24">
              <circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="4" />
              <path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v4a4 4 0 00-4 4H4z" />
            </svg>
            <span class="text-sm">Signing you in…</span>
          </div>
        }
      >
        <div class="max-w-sm w-full rounded-lg border border-white/10 bg-bg-secondary p-6 text-center">
          <h1 class="text-base font-semibold text-text-primary">Sign-in failed</h1>
          <p class="text-sm text-accent-red mt-2 break-words">{authError()}</p>
          <div class="mt-5 flex gap-2 justify-center">
            <button
              class="px-4 py-2 rounded-lg text-sm font-semibold bg-[#5865F2] hover:bg-[#4752c4] text-white transition-colors"
              onClick={() => void login(returnTo())}
            >
              Try again
            </button>
            <button
              class="px-4 py-2 rounded-lg text-sm font-medium border border-white/10 text-text-secondary hover:text-text-primary hover:bg-white/5 transition-colors"
              onClick={() => navigate(returnTo(), { replace: true })}
            >
              Go back
            </button>
          </div>
        </div>
      </Show>
    </div>
  );
}
