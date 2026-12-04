// The one line about the round in play: how fresh it is and what its placings
// mean. Paused feeds say so here too; a refused one says nothing at all.

import { createMemo, createSignal, onCleanup, Show } from 'solid-js';
import { isDistanceOnly } from '@tpg-kit/board';
import type { LeaderboardSnapshot } from '@tpg-kit/board';
import type { LiveBoard } from './useLiveBoard';
import { latestRound, updatedAgo } from '@tpg-kit/board';
import { UnverifiedMark } from './parts';

export function LiveStrip(props: { snapshot: LeaderboardSnapshot; live: LiveBoard }) {
  const [now, setNow] = createSignal(Date.now());
  const clock = setInterval(() => setNow(Date.now()), 1000);
  onCleanup(() => clearInterval(clock));

  /** The live round on the board, when it's the feed's. */
  const round = createMemo(() => {
    const last = latestRound(props.snapshot);
    const id = props.live.feed()?.round?.id;
    return last?.live && id != null && last.botRoundId === id ? last : null;
  });
  const waiting = () => round()?.rows.some((row) => row.unverified) ?? false;
  const closed = () => props.live.feed()?.round?.status === 'closed';

  return (
    <>
      <Show when={props.live.paused()}>
        <p class="lb-live-strip text-text-muted">Live updates are paused for now, so you're seeing the last results the host published.</p>
      </Show>
      <Show when={round()}>
        {(r) => (
          <div class="lb-live-strip">
            <span class="inline-flex items-center gap-1.5 text-text-primary font-medium">
              <span class="lb-live lb-live-sm" />
              {r().name ?? `Round ${r().index}`}
              <span class="text-text-muted font-normal">· {closed() ? 'closed' : 'live'}</span>
            </span>
            <Show when={props.live.asOf() != null}>
              <span class="text-text-muted tabular-nums">{updatedAgo(now() - props.live.asOf()!)}</span>
            </Show>
            <span class="text-text-muted">
              {isDistanceOnly(r())
                ? 'The host keeps the scoring private, so I can only order this round by distance. Points and cuts come when they finish it.'
                : 'Placings are provisional until the host finishes the round.'}
            </span>
            <Show when={waiting()}>
              <span class="inline-flex items-center gap-1 text-text-muted">
                <UnverifiedMark always /> not yet verified
              </span>
            </Show>
          </div>
        )}
      </Show>
    </>
  );
}
