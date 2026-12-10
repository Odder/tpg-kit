// The guard for vitest.config.ts: this project must run on Solid's browser build. On the server
// build (what the node condition picks) a memo computes once, an effect never runs and a store's
// setter doesn't notify, so every other test here would prove nothing. If this fails, the
// aliases or the inline setting in vitest.config.ts stopped working.
import { isServer } from '@solidjs/web';
import { createEffect, createMemo, createRoot, createSignal, createStore, flush } from 'solid-js';
import { expect, it } from 'vitest';

it("runs on Solid's browser build: memos, effects and stores react", () => {
  const seen: number[] = [];
  const [n, setN] = createSignal(1);
  const [store, setStore] = createStore({ n: 1 });
  const dispose = createRoot((dispose) => {
    const doubled = createMemo(() => n() * 2);
    createEffect(
      () => doubled() + store.n,
      (sum) => void seen.push(sum),
    );
    return dispose;
  });
  flush();
  setN(2);
  flush();
  setStore((s) => {
    s.n = 10;
  });
  flush();
  dispose();
  setN(3); // disposed: nothing runs
  flush();
  expect(seen).toEqual([3, 5, 14]);
  expect(isServer).toBe(false);
});
