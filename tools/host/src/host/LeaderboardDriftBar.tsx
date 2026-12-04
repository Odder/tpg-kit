// A bottom bar that appears in the host tool when the published leaderboard is
// out of date — i.e. submissions / setup / round coordinates have changed since
// the last publish. "Update now" runs the one-click republish, which restamps
// the content hash and clears the bar.

import { createSignal, Show } from 'solid-js';
import { boardHasDrift, working, storageFull, hostOutdated } from '../stores/host';
import { republishLiveBoard } from '../lib/leaderboard/republish';
import { link } from '@tpg-kit/shell';

export function LeaderboardDriftBar() {
  const [updating, setUpdating] = createSignal(false);
  const [error, setError] = createSignal<string | null>(null);

  // Never while edits aren't being saved (storage full, or an out-of-date tab):
  // "update" would push a state that isn't what's stored.
  const show = () => boardHasDrift() && !storageFull() && !hostOutdated();

  async function update() {
    setUpdating(true);
    setError(null);
    const res = await republishLiveBoard();
    setUpdating(false);
    // Success updates `published.contentHash` → boardHasDrift clears → bar hides.
    if (!res.ok) setError(res.error);
  }

  return (
    <Show when={show()}>
      <div class="fixed bottom-3 left-1/2 -translate-x-1/2 z-40 max-w-xl w-[calc(100%-1.5rem)]">
        <div class="flex items-center gap-3 px-4 py-2.5 rounded-lg shadow-lg border border-accent-blue/40 bg-[#0f1729]">
          <svg class="w-5 h-5 flex-shrink-0 text-accent-blue" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path
              stroke-linecap="round"
              stroke-linejoin="round"
              stroke-width="2"
              d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15"
            />
          </svg>
          <div class="min-w-0 flex-1">
            <p class="text-text-primary font-medium leading-tight text-sm">You have changes that affect the leaderboard</p>
            <Show when={error()} fallback={<p class="text-text-muted text-xs mt-0.5">Your published board is out of date.</p>}>
              <p class="text-accent-red text-xs mt-0.5">{error()}</p>
            </Show>
          </div>
          <a
            href={link('boards:board', { slug: String(working.published?.slug) }) ?? undefined}
            target="_blank"
            rel="noopener"
            class="flex-shrink-0 px-2 py-1 rounded-md text-xs text-text-secondary border border-white/10 hover:text-text-primary hover:bg-white/5 transition-colors"
          >
            view ↗
          </a>
          <button
            class="flex-shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold bg-accent-blue text-white hover:bg-accent-blue/80 disabled:opacity-60 transition-colors"
            disabled={updating()}
            onClick={() => void update()}
          >
            <Show when={updating()}>
              <svg class="w-3.5 h-3.5 animate-spin" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  stroke-width="2"
                  d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15"
                />
              </svg>
            </Show>
            {updating() ? 'Updating…' : 'Update now'}
          </button>
        </div>
      </div>
    </Show>
  );
}
