// The guard for vitest.config.ts: this project must run on Solid's browser build. On the server
// build (what the node condition picks) a memo computes once, an effect never runs and a store's
// setter doesn't notify, so every other test here would prove nothing. If this fails, the
// aliases or the inline setting in vitest.config.ts stopped working.
import { createEffect, createMemo, createRoot, createSignal } from 'solid-js';
import { createStore } from 'solid-js/store';
import { isServer } from 'solid-js/web';
import { expect, it } from 'vitest';

it("runs on Solid's browser build: memos, effects and stores react", () => {
  const seen: number[] = [];
  const [n, setN] = createSignal(1);
  const [store, setStore] = createStore({ n: 1 });
  const dispose = createRoot((dispose) => {
    const doubled = createMemo(() => n() * 2);
    createEffect(() => seen.push(doubled() + store.n));
    return dispose;
  });
  setN(2);
  setStore('n', 10);
  dispose();
  setN(3); // disposed: nothing runs
  expect(seen).toEqual([3, 5, 14]);
  expect(isServer).toBe(false);
});
