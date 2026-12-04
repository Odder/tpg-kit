// The Maps loader's behaviour, as a suite: the key (trimmed, '' when unset), the one shared promise,
// the error texts, an already-loaded google.maps, and the script it adds. `load(key)` gives a fresh
// module with that key configured through setGoogleMapsKey.

import { afterEach, describe, expect, it } from 'vitest';

export interface MapsModule {
  googleMapsKey(): string;
  hasGoogleMaps(): boolean;
  // biome-ignore lint/suspicious/noExplicitAny: google.maps, untyped on purpose (as the module has it)
  loadGoogleMaps(): Promise<any>;
}

type Script = { src?: string; async?: boolean; onerror?: () => void };
type G = { window?: Record<string, unknown>; document?: unknown };
const g = globalThis as unknown as G;

function installDom(windowProps: Record<string, unknown> = {}) {
  const added: Script[] = [];
  g.window = { ...windowProps };
  g.document = {
    createElement: (tag: string) => {
      if (tag !== 'script') throw new Error(`unexpected element ${tag}`);
      return {} as Script;
    },
    head: { appendChild: (s: Script) => added.push(s) },
  };
  return { win: g.window, added };
}

export function googleMapsSuite(load: (key: string | undefined) => Promise<MapsModule>): void {
  describe('the Google Maps loader', () => {
    afterEach(() => {
      delete g.window;
      delete g.document;
    });

    it("reads the key trimmed, '' when there is none", async () => {
      expect((await load('  a-key ')).googleMapsKey()).toBe('a-key');
      expect((await load('  a-key ')).hasGoogleMaps()).toBe(true);
      expect((await load(undefined)).googleMapsKey()).toBe('');
      expect((await load('   ')).hasGoogleMaps()).toBe(false);
    });

    it('without a key, rejects every time with the same promise, and adds nothing', async () => {
      const { added } = installDom();
      const m = await load(undefined);
      const a = m.loadGoogleMaps();
      await expect(a).rejects.toThrow('VITE_GOOGLE_MAPS_KEY is not set');
      expect(m.loadGoogleMaps()).toBe(a);
      expect(added).toEqual([]);
    });

    it('takes a google.maps that is already there', async () => {
      const maps = { Map: 'already' };
      installDom({ google: { maps } });
      await expect((await load('k')).loadGoogleMaps()).resolves.toBe(maps);
    });

    it('adds one async script with the key and a callback, and resolves when the callback runs', async () => {
      const { win, added } = installDom();
      const m = await load('k&y');
      const p = m.loadGoogleMaps();
      expect(m.loadGoogleMaps()).toBe(p);
      expect(added.map((s) => [s.src, s.async])).toEqual([
        ['https://maps.googleapis.com/maps/api/js?key=k%26y&v=weekly&loading=async&callback=__tpgGoogleMapsReady', true],
      ]);
      const maps = { Map: 'loaded' };
      win.google = { maps };
      (win.__tpgGoogleMapsReady as () => void)();
      await expect(p).resolves.toBe(maps);
    });

    it('rejects when the script fails to load', async () => {
      const { added } = installDom();
      const p = (await load('k')).loadGoogleMaps();
      added[0].onerror?.();
      await expect(p).rejects.toThrow('Failed to load the Google Maps JS API');
    });
  });
}
