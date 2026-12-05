// The ui packages' browser-build checks, one copy for all of them: each package's
// src/browser-build.test.ts calls browserBuildTests(), so they run in that package's own vitest
// project, on the Solid its vitest.config.ts resolves. The preset (solid.ts) aliases `solid-js` for
// every importer, this file included, so these imports get the same copy the package's components do.
//
// The component tests mean something only on Solid's browser build, in a document. On the server
// build `isServer` is true, a memo computes once and an effect never runs.
import { isServer, render } from '@solidjs/web';
import { createEffect, createRoot, createSignal, flush, getOwner } from 'solid-js';
import { describe, expect, it } from 'vitest';

/** Registers the checks, under "the test environment", in the test file that calls it. */
export function browserBuildTests(): void {
  describe('the test environment', () => {
    it("runs Solid's browser build", () => {
      expect(isServer).toBe(false);
    });

    it('has a document (jsdom)', () => {
      expect(typeof document.createElement).toBe('function');
      expect(navigator.userAgent).toMatch(/jsdom/);
    });

    it('runs effects again when a signal changes, at the flush after the write', () => {
      const seen: number[] = [];
      const [n, setN] = createSignal(1);
      const dispose = createRoot((d) => {
        createEffect(
          () => n(),
          (value) => void seen.push(value),
        );
        return d;
      });
      // An effect runs first at the flush after it's made, and a write shows at the next one.
      expect(seen).toEqual([]);
      flush();
      setN(2);
      expect(seen).toEqual([1]);
      flush();
      dispose();
      expect(seen).toEqual([1, 2]);
    });

    it('flushes by itself, a microtask after a write', async () => {
      const [n, setN] = createSignal(1);
      setN(2);
      expect(n()).toBe(1);
      await Promise.resolve();
      expect(n()).toBe(2);
    });

    it('has one solid-js: `render` builds its root in the copy the components use', () => {
      // With two copies (the workspace run loaded a second one under solid-js/web before
      // vitest.config.ts pinned them), a component sees no owner here and nothing it renders reacts.
      let owner: ReturnType<typeof getOwner> = null;
      const dispose = render(() => {
        owner = getOwner();
        return null;
      }, document.createElement('div'));
      dispose();
      expect(owner).not.toBeNull();
    });
  });
}
