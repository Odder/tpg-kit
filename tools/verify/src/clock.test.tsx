// The page's one-second clock, which the countdown and the arriving randomness read: it ticks while
// the page is up, and stops with it. The clock is vitest's (the interval and Date only: promises and
// timeouts stay real), so the page's interval is the one timer it counts.
import { createRouter, memoryHistory } from '@solidjs/router';
import { render } from '@solidjs/web';
import type { FairDrawContract } from '@tpg-kit/fairdraw';
import { flush } from 'solid-js';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Verify } from './Verify';
import { CLOCK, DRAW } from './verify.cases.test-utils';

/** A draw an hour after CLOCK: the page counts down to it. */
const SOON: FairDrawContract = { ...DRAW, target: { ...DRAW.target, drawTimeUtc: new Date(CLOCK + 3_600_000).toISOString() }, seed: 'synthetic soon' };

vi.mock('@tpg-kit/shell/api', () => ({
  siteApi: () => ({ fairdraw: { get: async (code: string) => (code === 'Soon1' ? structuredClone(SOON) : null) } }),
  siteFetch: () => (url: string) => globalThis.fetch(url),
}));
vi.mock('@tpg-kit/shell', () => ({ installedSite: () => ({ platform: { dataUrl: '/data/' } }), boundariesUrlFor: () => '/data/countries-10m.geojson' }));
vi.mock('@tpg-kit/map', async (importOriginal) => ({ ...(await importOriginal<object>()), ...(await import('./map-probe.test-utils')) }));

let dispose = () => {};
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
  vi.setSystemTime(CLOCK);
});
afterEach(() => {
  dispose();
  document.body.replaceChildren();
  vi.useRealTimers();
});

const open = (path: string) => {
  const Router = createRouter({ routes: [{ path: '*all', component: () => null }], history: memoryHistory(path) });
  const root = document.createElement('div');
  document.body.append(root);
  dispose = render(() => <Router>{() => <Verify />}</Router>, root);
  flush();
};
/** The countdown's big figures, while the draw is still to come. */
const countdown = () => document.querySelector('.text-3xl.tabular-nums')?.textContent ?? null;

it('ticks while the page is up, and stops with it', async () => {
  open('/verify?c=Soon1');
  for (let i = 0; i < 50 && countdown() === null; i++) await new Promise((r) => setTimeout(r, 0));
  const first = countdown();
  expect(first).toMatch(/^01:00:\d\d$/);
  await vi.advanceTimersByTimeAsync(1000);
  flush();
  expect(countdown()).not.toBe(first);
  expect(vi.getTimerCount()).toBe(1);

  dispose();
  dispose = () => {};
  expect(vi.getTimerCount()).toBe(0);
});
