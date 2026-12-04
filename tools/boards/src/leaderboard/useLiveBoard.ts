// Keeps an open board current while its round is in play: asks for the live
// feed and the board's version together, right away, then every half a minute
// while the tab is visible, and straight away when it's looked at again.

import { createEffect, createMemo, createSignal, onCleanup, untrack, type Accessor } from 'solid-js';
import type { LiveFeed } from '@tpg-kit/board';
import type { LiveFeedResult } from '@tpg-kit/client';
import type { LeaderboardSnapshot } from '@tpg-kit/board';

/** The Worker's copy is fresh for 45 seconds, so a new post shows within about 75. */
const POLL_MS = 30_000;
/** Flicking between tabs shouldn't turn into a burst of requests. */
const MIN_GAP_MS = 5_000;

/** Same posts → same board: a quiet spell doesn't redraw anything. */
const sameRound = (a: LiveFeed | null, b: LiveFeed | null): boolean => a === b || (!!a && !!b && JSON.stringify(a.round) === JSON.stringify(b.round));

export interface LiveBoard {
  feed: Accessor<LiveFeed | null>;
  /** When the feed on screen was read from the bot (epoch ms). */
  asOf: Accessor<number | null>;
  /** The bot couldn't be read: the board shows what the host published. */
  paused: Accessor<boolean>;
}

export function useLiveBoard(options: {
  published: Accessor<LeaderboardSnapshot | null>;
  readFeed: () => Promise<LiveFeedResult>;
  readVersion: () => Promise<number | null>;
  /** The host published since this page loaded: fetch the board again. */
  onBoardChanged: () => Promise<void>;
}): LiveBoard {
  const [feed, setFeed] = createSignal<LiveFeed | null>(null, { equals: sameRound });
  const [asOf, setAsOf] = createSignal<number | null>(null);
  const [paused, setPaused] = createSignal(false);

  const watching = createMemo(() => {
    const board = options.published();
    return !!board?.liveFeed && board.status !== 'final';
  });

  function show(result: LiveFeedResult) {
    if (result.status === 'unreachable') return; // a blip: keep what's on screen
    if (result.status === 'refused' || result.feed.paused) {
      setFeed(null);
      setAsOf(null);
      setPaused(result.status === 'ok');
      return;
    }
    setFeed(result.feed);
    setAsOf(result.feed.asOf);
    setPaused(false);
  }

  let lastVersion: number | null = null;

  createEffect(() => {
    if (!watching()) {
      setFeed(null);
      setAsOf(null);
      setPaused(false);
      return;
    }

    let stopped = false;
    let running = false;
    let lastRun = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const schedule = () => {
      clearTimeout(timer);
      if (document.visibilityState === 'visible') timer = setTimeout(() => void tick(), POLL_MS);
    };

    async function tick() {
      if (running) return;
      running = true;
      lastRun = Date.now();
      clearTimeout(timer);
      try {
        const [result, version] = await Promise.all([options.readFeed(), options.readVersion()]);
        if (stopped) return;
        show(result);
        if (version != null) {
          const changed = lastVersion != null && version !== lastVersion;
          lastVersion = version;
          if (changed) await options.onBoardChanged();
        }
      } finally {
        running = false;
        if (!stopped) schedule();
      }
    }

    const onVisibility = () => {
      if (document.visibilityState !== 'visible') clearTimeout(timer);
      else if (Date.now() - lastRun >= MIN_GAP_MS) void tick();
      else schedule();
    };

    document.addEventListener('visibilitychange', onVisibility);
    untrack(() => void tick());
    onCleanup(() => {
      stopped = true;
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisibility);
    });
  });

  return { feed, asOf, paused };
}
