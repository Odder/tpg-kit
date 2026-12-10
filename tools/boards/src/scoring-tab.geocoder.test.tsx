// The Scoring tab's sandbox scores again when the geocoder becomes ready. The tab reads
// @tpg-kit/geocoder's Readable through fromReadable (ScoringTab.tsx's geocoderReady, and the memo's
// first line). The equivalence cases never load the geocoder (their loadGeocoder only logs the call),
// so here the readiness is a Readable the test sets, and the sandbox's scorings are counted.
import type { Readable } from '@tpg-kit/base';
import { geocoderReady } from '@tpg-kit/geocoder';
import { render } from '@solidjs/web';
import { flush } from 'solid-js';
import { describe, expect, it, vi } from 'vitest';
import { SCORED } from './board.cases.test-utils';
import { scoredBoard } from './boards.world.test-utils';
import { ScoringTab } from './leaderboard/ScoringTab';

const scorings = vi.hoisted(() => ({ n: 0 }));
vi.mock('maplibre-gl', async () => (await import('./boards.mocks.test-utils')).maplibreMock());
vi.mock('@tpg-kit/map', async (o) => (await import('./boards.mocks.test-utils')).mapMock(await o()));
vi.mock('@tpg-kit/geocoder', async (o) => {
  const { createReadable } = await import('@tpg-kit/base');
  return { ...(await o<object>()), geocoderReady: createReadable(false), loadGeocoder: async () => false };
});
vi.mock('@tpg-kit/board', async (o) => {
  const board = await o<typeof import('@tpg-kit/board')>();
  return {
    ...board,
    scoreSandbox: (...args: Parameters<typeof board.scoreSandbox>) => {
      scorings.n++;
      return board.scoreSandbox(...args);
    },
  };
});

describe("the Scoring tab's sandbox and the geocoder", () => {
  it('scores again once the geocoder is ready, and not before', async () => {
    const snapshot = scoredBoard(SCORED).snapshot;
    const host = document.body.appendChild(document.createElement('div'));
    const dispose = render(() => <ScoringTab snapshot={snapshot} />, host);
    try {
      await Promise.resolve();
      expect(host.querySelector('.lb-sc-table')).not.toBeNull();
      const before = scorings.n;
      expect(before).toBeGreaterThan(0);
      await Promise.resolve();
      expect(scorings.n).toBe(before);
      (geocoderReady as Readable<boolean> & { set(v: boolean): void }).set(true);
      // the write shows, and the sandbox scores again, at Solid's next flush
      flush();
      expect(scorings.n).toBe(before + 1);
    } finally {
      dispose();
      host.remove();
    }
  });
});
