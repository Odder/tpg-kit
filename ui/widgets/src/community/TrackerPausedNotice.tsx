// "Your player data is going stale and I can't refresh it" — shown where tracker
// data is USED, not only on the tracker page.
//
// Deliberately not a toast: the pause isn't a response to anything the user just
// did, and a notice that interrupts (then disappears) on an unrelated page is
// both easy to miss and easy to resent. This sits in the places where stale
// player data actually changes what you see — the player picker, and the
// dataset card on the tracker page — and stays put until it's no longer true.

import { Show } from 'solid-js';
import { useServices } from '../services';

export function TrackerPausedNotice(props: { class?: string }) {
  const {
    api,
    auth: { login },
    sources: { trackerUpdatesPaused, trackerAgeLabel },
  } = useServices();
  const isUsingMockBackend = api.kind === 'mock';
  return (
    <Show when={trackerUpdatesPaused()}>
      <div class={`flex items-center gap-2 rounded-lg border border-accent-orange/25 bg-accent-orange/[0.07] px-2.5 py-2 ${props.class ?? ''}`} role="status">
        <svg class="w-3.5 h-3.5 text-accent-orange shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
          <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 8v4l3 2m6-2a9 9 0 11-18 0 9 9 0 0118 0z" />
        </svg>
        <p class="text-[11px] text-text-secondary flex-1 min-w-0">
          Your player data is <span class="text-text-primary">{trackerAgeLabel()}</span> old — I can't refresh it while you're signed out.
        </p>
        <button
          class="shrink-0 px-2 py-1 rounded-md text-[11px] font-medium bg-[#5865F2] hover:bg-[#4752c4] text-white
                 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
          onClick={() => login()}
          disabled={isUsingMockBackend}
          title={isUsingMockBackend ? 'Disabled while the mock backend is active — use mock login' : undefined}
        >
          Sign in
        </button>
      </div>
    </Show>
  );
}
