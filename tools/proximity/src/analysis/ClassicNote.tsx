/**
 * One quiet line at the top of the Classic pages: Closest & Midpoint moved
 * into Analysis. "Open this there" carries the page's current target along
 * (in the setup you're in over there). Dismissed once, gone everywhere.
 */
import { createSignal, Show } from 'solid-js';
import { A } from '@solidjs/router';
import { encodeURLState, targetModeToUrlType } from '@tpg-kit/links';
import type { createTargetStore } from '@tpg-kit/widgets';

const DISMISS_KEY = 'tpg_classic_note_dismissed';

export function ClassicNote(props: { scoring: 'closest' | 'midpoint'; targets: ReturnType<typeof createTargetStore> }) {
  const [dismissed, setDismissed] = createSignal(
    (() => {
      try {
        return localStorage.getItem(DISMISS_KEY) === '1';
      } catch {
        return false;
      }
    })(),
  );

  const href = () => {
    const valid = props.targets.validTargets();
    if (valid.length === 0) return '/analysis/proximity';
    // Midpoint scores against points only.
    const type = props.scoring === 'midpoint' ? 'p' : targetModeToUrlType(props.targets.targetMode());
    const radius = props.targets.circleRadius();
    const entries = valid.map((t) =>
      type === 'l' && t.lineEnd
        ? [t.coord.lat, t.coord.lng, t.lineEnd.lat, t.lineEnd.lng]
        : type === 'c'
          ? [t.coord.lat, t.coord.lng, radius]
          : [t.coord.lat, t.coord.lng],
    );
    return `/analysis/proximity${encodeURLState({ targets: { type, entries }, scoring: props.scoring })}`;
  };

  return (
    <Show when={!dismissed()}>
      <div class="flex items-center gap-2 px-3 py-2 rounded-lg border border-accent-blue/25 bg-accent-blue/10 text-xs text-text-secondary">
        <span class="flex-1 min-w-0">
          Closest & Midpoint now live together in <span class="text-text-primary font-medium">Proximity</span>.{' '}
          <A href={href()} class="text-accent-blue hover:underline whitespace-nowrap">
            Open this there →
          </A>
        </span>
        <button
          type="button"
          class="p-1 -mr-1 rounded text-text-muted hover:text-text-primary hover:bg-white/10 transition-colors shrink-0"
          title="Hide this note"
          onClick={() => {
            setDismissed(true);
            try {
              localStorage.setItem(DISMISS_KEY, '1');
            } catch {}
          }}
        >
          <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12" />
          </svg>
        </button>
      </div>
    </Show>
  );
}
