// @vitest-environment jsdom
// The file while it stays open: its clock and its connection. The recorded cases (offline.cases)
// open the file at one moment and in one state of the network; these let time pass and the network
// go, which is how a file opened before the draw and left open meets them.
//
// - The clock ticks: the countdown runs down, and when the draw's round is out the file verifies by
//   itself, once, with nobody pressing anything.
// - Going offline while it's open hands over to the randomness by hand: the file doesn't try the
//   network when the draw comes, and doesn't start by itself when the connection is back.
// - The clock stops with the page: no timer is left once it's gone.
//
// The clock is vitest's (the interval and Date only: promises and timeouts stay real). drand never
// answers here, so a run that starts stays at "Verifying the draw…": what's pinned is that it started.
import '../../../tooling/vitest/jsdom.test-utils';
import { render } from '@solidjs/web';
import { beaconReadyTime, QUICKNET } from '@tpg-kit/fairdraw';
import { flush } from 'solid-js';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { OfflineVerify } from './OfflineVerify';
import { contract, FUTURE, gen } from './offline.proofs.test-utils';

/** A draw still to come, and the moment its round is out. */
const SOON = contract('tpg-gen.v4', { drawTimeUtc: FUTURE, seed: 'synthetic offline round 3', generation: gen({}) });
const DRAWS_AT = beaconReadyTime(SOON, QUICKNET) * 1000;

let dispose = () => {};
/** Every request the page made: none answers. */
let asked: string[] = [];
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
  // Two and a half seconds before the draw's round is out.
  vi.setSystemTime(DRAWS_AT - 2500);
  asked = [];
  vi.stubGlobal(
    'fetch',
    vi.fn((input: RequestInfo | URL) => {
      asked.push(String(input instanceof Request ? input.url : input));
      return new Promise<Response>(() => {});
    }),
  );
  history.replaceState(null, '', `/verify.html#contract=${btoa(unescape(encodeURIComponent(JSON.stringify(SOON))))}`);
  const root = document.createElement('div');
  document.body.append(root);
  dispose = render(() => <OfflineVerify />, root);
  flush();
});
afterEach(() => {
  dispose();
  document.body.replaceChildren();
  history.replaceState(null, '', '/');
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const text = () => document.body.textContent ?? '';
/** The countdown's big figures, while the draw is still to come. */
const countdown = () => document.querySelector('.text-4xl.tabular-nums')?.textContent ?? null;
const button = (label: string) => [...document.querySelectorAll('button')].find((b) => b.textContent?.trim() === label) ?? null;
/** Let the clock run: the page's interval ticks once a second. */
const pass = async (ms: number) => {
  await vi.advanceTimersByTimeAsync(ms);
  flush();
};

it('counts down to the draw, second by second, and then verifies by itself', async () => {
  expect(text()).toContain('Draw locked · fires in');
  expect(countdown()).toBe('00:00:02');
  await pass(1000);
  expect(countdown()).toBe('00:00:01');
  expect(asked).toEqual([]);
  expect(text()).not.toContain('Verifying the draw…');
  await pass(2000);
  // The draw's round is out: the countdown is gone and a run is going, asking drand's relays.
  expect(countdown()).toBeNull();
  expect(text()).toContain('Verifying the draw…');
  expect(asked.length).toBeGreaterThan(0);
  expect(asked.every((url) => url.includes(SOON.beacon.chainHash))).toBe(true);
  // Once for the page's life: more time starts no second run.
  const once = asked.length;
  await pass(5000);
  expect(asked).toHaveLength(once);
});

it('going offline while it’s open hands over to the randomness by hand: no run by itself when the draw comes, nor when the connection is back', async () => {
  window.dispatchEvent(new Event('offline'));
  flush();
  expect(text()).toContain('Airgap mode');
  expect(countdown()).toBe('00:00:02');
  await pass(3000);
  // The draw's round is out, with no connection: nothing is asked, and the page offers the round by
  // hand, not the button that would fetch it.
  expect(countdown()).toBeNull();
  expect(asked).toEqual([]);
  expect(text()).toContain('Step 2 — paste what you see');
  expect(button('Verify the draw')).toBeNull();
  expect(button('← back to automatic')).toBeNull();
  // The connection is back: still by hand, until the person says otherwise.
  window.dispatchEvent(new Event('online'));
  flush();
  expect(text()).not.toContain('Airgap mode');
  expect(asked).toEqual([]);
  expect(text()).toContain('Step 2 — paste what you see');
  expect(button('← back to automatic')).not.toBeNull();
  await pass(3000);
  expect(asked).toEqual([]);
});

it('stops its clock when it goes: no timer is left once the page is gone', async () => {
  expect(countdown()).toBe('00:00:02');
  await pass(1000);
  expect(countdown()).toBe('00:00:01');
  expect(vi.getTimerCount()).toBe(1);
  dispose();
  dispose = () => {};
  expect(vi.getTimerCount()).toBe(0);
});
