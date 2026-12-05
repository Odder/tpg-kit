// These pin what page-share does. The handler is one module-level signal (the nav reads it), so
// every test unmounts what it mounts.
import { createEffect, createRoot, flush } from 'solid-js';
import { describe, expect, it } from 'vitest';
import { pageShareHandler, usePageShare } from './page-share';

/** Mounts a "page" that calls usePageShare(fn) and lets it settle; returns its unmount (settled too). */
const mount = (fn: () => void) => {
  const dispose = createRoot((dispose) => {
    usePageShare(fn);
    return dispose;
  });
  flush();
  return () => {
    dispose();
    flush();
  };
};

describe('usePageShare and pageShareHandler', () => {
  it('a mounted page owns the Share button until it unmounts', () => {
    expect(pageShareHandler()).toBe(null);
    const calls: string[] = [];
    const share = () => calls.push('shared');
    const dispose = mount(share);
    expect(pageShareHandler()).toBe(share); // the function itself, not called on the way in
    pageShareHandler()?.(); // what the nav does
    expect(calls).toEqual(['shared']);
    dispose();
    expect(pageShareHandler()).toBe(null);
  });

  it("an older page unmounting after a newer one mounted leaves the newer one's handler", () => {
    const first = () => {};
    const second = () => {};
    const disposeFirst = mount(first);
    const disposeSecond = mount(second);
    expect(pageShareHandler()).toBe(second);
    disposeFirst(); // not the current handler: left alone
    expect(pageShareHandler()).toBe(second);
    disposeSecond();
    expect(pageShareHandler()).toBe(null);
  });

  it('the nav follows it reactively', () => {
    const seen: (string | null)[] = [];
    const share = () => {};
    const stop = createRoot((dispose) => {
      createEffect(
        () => (pageShareHandler() === share ? 'page' : pageShareHandler() === null ? null : 'other'),
        (who) => void seen.push(who),
      );
      return dispose;
    });
    const dispose = mount(share);
    dispose();
    stop();
    expect(seen).toEqual([null, 'page', null]);
  });

  it('registers once the page has settled, not during its setup', () => {
    const share = () => {};
    const dispose = createRoot((dispose) => {
      usePageShare(share);
      return dispose;
    });
    expect(pageShareHandler()).toBe(null);
    flush();
    expect(pageShareHandler()).toBe(share);
    dispose();
    flush();
    expect(pageShareHandler()).toBe(null);
  });

  it('a page swapped for another in one flush leaves the newer handler', () => {
    const first = () => {};
    const second = () => {};
    const disposeFirst = mount(first);
    const disposeSecond = createRoot((dispose) => {
      usePageShare(second);
      return dispose;
    });
    disposeFirst(); // flushes both: the first page's cleanup and the second's registration
    expect(pageShareHandler()).toBe(second);
    disposeSecond();
    flush();
    expect(pageShareHandler()).toBe(null);
  });
});
