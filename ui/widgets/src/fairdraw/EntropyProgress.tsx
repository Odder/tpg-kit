import { Show } from 'solid-js';
import { publishedRounds } from '@tpg-kit/fairdraw';

/**
 * EntropyProgress — the live pulse of a draw.
 *
 * Before the draw: shows the beacon's randomness "arriving" — how many of the
 * mixed rounds have been published so far. This is pure clock math (a round
 * exists once its scheduled time passes), so it ticks live even in airgap mode.
 *
 * While verifying: shows fetch progress ("gathering round X of N").
 *
 * Single-round draws skip the arrival display (nothing arrives until the moment
 * itself) but still show fetch progress.
 */
export function EntropyProgress(props: {
  rounds: number[];
  nowMs: number;
  /** Fetch progress once verification starts, or null before. */
  fetching?: { done: number; total: number } | null;
}) {
  const total = () => props.rounds.length;
  const published = () => publishedRounds(props.rounds, props.nowMs);
  const pct = (n: number, t: number) => (t > 0 ? Math.round((n / t) * 100) : 0);

  return (
    <Show when={props.fetching || total() > 1}>
      <div class="space-y-1">
        <Show
          when={props.fetching}
          fallback={
            <>
              <div class="flex items-center justify-between text-[11px]">
                <span class="text-text-muted">Randomness arriving</span>
                <span class="text-text-secondary tabular-nums">
                  {published()}/{total()} rounds published
                </span>
              </div>
              <div class="h-1.5 rounded-full bg-white/10 overflow-hidden">
                <div class="h-full rounded-full bg-accent-blue transition-all duration-1000" style={{ width: `${pct(published(), total())}%` }} />
              </div>
              <p class="text-[11px] text-text-muted">
                {published() === 0
                  ? 'None of the randomness exists yet — the result is unknowable.'
                  : published() < total()
                    ? 'The beacon is publishing the rounds this draw will mix. The last one lands right at the draw time.'
                    : 'All rounds published — verifying any moment now.'}
              </p>
            </>
          }
        >
          {(f) => (
            <>
              <div class="flex items-center justify-between text-[11px]">
                <span class="text-text-muted">Gathering randomness</span>
                <span class="text-text-secondary tabular-nums">
                  {f().done}/{f().total} rounds
                </span>
              </div>
              <div class="h-1.5 rounded-full bg-white/10 overflow-hidden">
                <div class="h-full rounded-full bg-accent-green transition-all duration-200" style={{ width: `${pct(f().done, f().total)}%` }} />
              </div>
            </>
          )}
        </Show>
      </div>
    </Show>
  );
}
