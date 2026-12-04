// First-run gate for the analysis pages (World Cup, Tournament). Their numbers
// are built entirely from tracker coverage, so without an import there is
// literally nothing to show — instead of a wall of empty tabs, greet the user
// and run the import right here. The copy is overridable so each page can say
// what *it* needs the data for.

import { createMemo, Show } from 'solid-js';
import { A } from '@solidjs/router';
import { Button } from '@tpg-kit/ui';
import { link } from '@tpg-kit/shell';
import { startImport, trackerImporting, trackerProgress, trackerReady } from '@tpg-kit/shell/tracker';

const PHASE_LABELS: Record<string, string> = {
  trackers: 'Reading the trackers sheet…',
  fetching: "Fetching everyone's maps…",
  building: 'Building the player index…',
  saving: 'Saving to your browser…',
};

export function ImportGate(props: { onImported: () => void; title?: string; blurb?: string }) {
  async function handleImport() {
    await startImport();
    if (trackerReady()) props.onImported();
  }

  const progress = trackerProgress;
  const percent = createMemo(() => {
    const p = progress();
    return p && p.total > 0 ? Math.min(1, p.completed / p.total) : null;
  });
  const statusText = createMemo(() => {
    const p = progress();
    return p?.message ?? PHASE_LABELS[p?.phase ?? ''] ?? 'Working on it…';
  });
  const failed = () => progress()?.phase === 'error';
  const rows = () => progress()?.rows ?? 0;

  return (
    <div class="flex items-center justify-center py-16">
      <div class="max-w-md w-full bg-bg-secondary border border-white/10 rounded-2xl px-8 py-10 text-center space-y-5">
        {/* Trophy waiting on its pedestal */}
        <div class="mx-auto w-16 h-16 rounded-full bg-accent-yellow/10 border border-accent-yellow/30 flex items-center justify-center">
          <svg class="w-8 h-8 text-accent-yellow" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path
              stroke-linecap="round"
              stroke-linejoin="round"
              stroke-width="1.5"
              d="M8 21h8m-4-4v4m-5.45-4h10.9a2 2 0 001.99-2.2L18.4 4H5.6L4.56 14.8A2 2 0 006.55 17zM5.6 4H3a2 2 0 00-2 2v1a3 3 0 003 3m14.4-6H21a2 2 0 012 2v1a3 3 0 01-3 3"
            />
          </svg>
        </div>

        <div class="space-y-2">
          <h2 class="text-lg font-semibold text-text-primary">{props.title ?? 'The forecast needs fuel ⛽'}</h2>
          <p class="text-sm text-text-secondary leading-relaxed">
            {props.blurb ??
              "I simulate every World Cup match from each player's real tracker coverage — thousands of photo spots per player. No trackers imported yet means there's nothing to crunch."}
          </p>
          <p class="text-xs text-text-muted">
            One import, a couple of minutes, stored only in your browser — and this page (plus the whole Tracker section) comes alive.
          </p>
        </div>

        <Show
          when={!trackerImporting()}
          fallback={
            <div class="space-y-3">
              <div class="flex items-center justify-center gap-2 text-sm text-text-secondary">
                <div class="animate-spin w-4 h-4 border-2 border-accent-yellow border-t-transparent rounded-full" />
                {statusText()}
              </div>
              <Show when={percent() !== null}>
                <div class="h-1.5 rounded-full bg-bg-tertiary overflow-hidden">
                  <div class="h-full bg-accent-yellow rounded-full transition-all duration-200" style={{ width: `${(percent() ?? 0) * 100}%` }} />
                </div>
              </Show>
              <Show when={rows() > 0}>
                <div class="text-[11px] text-text-muted">{rows().toLocaleString()} guesses collected so far</div>
              </Show>
            </div>
          }
        >
          <div class="space-y-3">
            <Show when={failed()}>
              <p class="text-xs text-accent-red">That didn't work: {progress()?.message ?? 'import failed.'} Give it another go?</p>
            </Show>
            <Button fullWidth size="lg" onClick={() => void handleImport()}>
              {failed() ? 'Try again' : 'Import trackers'}
            </Button>
            <p class="text-[11px] text-text-muted">
              Want to pick specific servers or games first?{' '}
              <Show when={link('tracker:settings')} fallback="Tracker settings →">
                {(href) => (
                  <A href={href()} class="text-accent-purple hover:underline">
                    Tracker settings →
                  </A>
                )}
              </Show>
            </p>
          </div>
        </Show>
      </div>
    </div>
  );
}
