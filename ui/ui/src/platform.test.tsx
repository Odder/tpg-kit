// The platform slot (D44): setUiPlatform({ storage, twemojiBaseUrl }). With Cellery's platform
// the components match their goldens (equivalence.test.tsx). This file pins the rest:
// the slot itself, and what Card and CollapsibleSidebar do without a platform or with a storage
// that fails. (The flags without a folder: equivalence-windows.test.tsx.)
import { render } from '@solidjs/web';
import { flush } from 'solid-js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cases } from './cases.test-utils';
import { $, type Case, click, play, type Run } from './equiv.test-utils';
import { Card, CollapsibleSidebar, setCardCollapsed } from './index';
import { installOldSite, kit } from './kit.test-utils';
import { setUiPlatform, twemojiBaseUrl, type UiStorageFailure, uiStorage } from './platform';

afterEach(() => {
  setUiPlatform(null);
  localStorage.clear();
  document.body.innerHTML = '';
});

const doms = (r: Run) => r.frames.map((f) => f.dom);
const byId = (id: string): Case => {
  const c = cases(kit).find((x) => x.id === id);
  if (!c) throw new Error(`no case ${id}`);
  return c;
};

describe('the slot', () => {
  it('without a platform: storage reads null and writes nowhere, and there is no Twemoji folder', () => {
    localStorage.setItem('tpg_collapse_a', 'true');
    expect(uiStorage.getItem('tpg_collapse_a')).toBeNull();
    uiStorage.setItem('tpg_collapse_b', 'true');
    expect(localStorage.getItem('tpg_collapse_b')).toBeNull();
    expect(twemojiBaseUrl()).toBeNull();
  });

  it('passes calls straight through to the installed storage', () => {
    const calls: string[] = [];
    const memory = new Map<string, string>([['tpg_sidebar_a', 'false']]);
    setUiPlatform({
      storage: {
        getItem: (k) => (calls.push(`get ${k}`), memory.get(k) ?? null),
        setItem: (k, v) => {
          calls.push(`set ${k}=${v}`);
          memory.set(k, v);
        },
      },
    });
    expect(uiStorage.getItem('tpg_sidebar_a')).toBe('false');
    expect(uiStorage.getItem('tpg_sidebar_b')).toBeNull();
    uiStorage.setItem('tpg_sidebar_b', 'true');
    expect(calls).toEqual(['get tpg_sidebar_a', 'get tpg_sidebar_b', 'set tpg_sidebar_b=true']);
  });

  it('works with localStorage itself (its methods keep their this)', () => {
    setUiPlatform({ storage: localStorage });
    uiStorage.setItem('tpg_collapse_x', 'false');
    expect(localStorage.getItem('tpg_collapse_x')).toBe('false');
    expect(uiStorage.getItem('tpg_collapse_x')).toBe('false');
  });

  it('gives the Twemoji folder without its trailing slashes; an empty one is none', () => {
    setUiPlatform({ twemojiBaseUrl: 'https://example.invalid/twemoji/svg' });
    expect(twemojiBaseUrl()).toBe('https://example.invalid/twemoji/svg');
    setUiPlatform({ twemojiBaseUrl: 'https://example.invalid/twemoji/svg//' });
    expect(twemojiBaseUrl()).toBe('https://example.invalid/twemoji/svg');
    setUiPlatform({ twemojiBaseUrl: '' });
    expect(twemojiBaseUrl()).toBeNull();
  });

  it('a platform without storage remembers nothing; one without a folder still remembers', () => {
    setUiPlatform({ twemojiBaseUrl: 'https://example.invalid/svg' });
    uiStorage.setItem('tpg_collapse_a', 'true');
    expect(localStorage.length).toBe(0);
    setUiPlatform({ storage: localStorage });
    uiStorage.setItem('tpg_collapse_a', 'true');
    expect(localStorage.getItem('tpg_collapse_a')).toBe('true');
    expect(twemojiBaseUrl()).toBeNull();
  });

  it('setUiPlatform(null) removes it', () => {
    installOldSite();
    expect(twemojiBaseUrl()).not.toBeNull();
    setUiPlatform(null);
    expect(twemojiBaseUrl()).toBeNull();
    expect(uiStorage.getItem('anything')).toBeNull();
  });
});

describe('without a platform, Card and CollapsibleSidebar remember nothing', () => {
  // Every Card and CollapsibleSidebar case, played without a platform, must look exactly like the
  // same case played on an empty store with Cellery's platform: the store is neither read nor
  // written. Folding and unfolding still work within a mount (the scripts do it).
  const remembering = cases(kit).filter((c) => /^(Card|CollapsibleSidebar) /.test(c.id));

  it('covers the stored-state cases', () => {
    expect(remembering.filter((c) => c.seed || c.before).map((c) => c.id)).toEqual([
      'Card remembered collapsed',
      'Card remembered open over defaultCollapsed',
      'Card opened before mounting (setCardCollapsed)',
      'Card folded before mounting (setCardCollapsed)',
      'CollapsibleSidebar desktop remembered open',
      'CollapsibleSidebar desktop remembered collapsed',
    ]);
  });

  for (const c of remembering)
    it(c.id, async () => {
      installOldSite();
      const reference = await play({ ...c, seed: undefined, before: undefined });
      setUiPlatform(null);
      const got = await play(c);
      expect(doms(got)).toEqual(doms(reference));
      expect(got.log).toEqual(reference.log);
      // Nothing written: localStorage holds the seed and nothing else.
      expect(got.storage).toEqual(c.seed ?? {});
    });

  it('Cellery’s platform would have remembered: the same cases differ with a platform', async () => {
    installOldSite();
    const seeded = await play(byId('Card remembered collapsed'));
    const fresh = await play({ ...byId('Card remembered collapsed'), seed: undefined });
    expect(doms(seeded)[0]).not.toBe(doms(fresh)[0]);
  });

  it('setCardCollapsed does nothing', () => {
    setCardCollapsed('targets', true);
    expect(localStorage.length).toBe(0);
  });
});

describe('a storage that fails', () => {
  // A storage whose reads fail, whose writes fail, or both (a browser that refuses site data).
  const denied = () => {
    throw new Error('storage denied');
  };
  const memory = new Map<string, string>();
  const STORAGES = {
    'reads fail': { getItem: (): string | null => denied(), setItem: (k: string, v: string) => void memory.set(k, v) },
    'writes fail': { getItem: (k: string) => memory.get(k) ?? null, setItem: (): void => denied() },
    'both fail': { getItem: (): string | null => denied(), setItem: (): void => denied() },
  };
  const mountIn = () => document.body.appendChild(document.createElement('div'));
  /** Which calls fail on each storage: what the platform must be told. */
  const FAILS = { 'reads fail': ['read'], 'writes fail': ['write'], 'both fail': ['read', 'write'] } as const;
  /** Installs `storage` with a handler, and returns what it was told. */
  const installed = (storage: (typeof STORAGES)[keyof typeof STORAGES]) => {
    const failures: UiStorageFailure[] = [];
    setUiPlatform({ storage, onStorageError: (failure) => failures.push(failure) });
    return failures;
  };

  for (const [name, storage] of Object.entries(STORAGES))
    it(`Card carries on (${name}): it starts from defaultCollapsed, still folds, and the platform is told`, () => {
      memory.clear();
      const failures = installed(storage);
      const root = mountIn();
      const dispose = render(
        () => (
          <Card title="Targets" collapsible storageKey="targets" defaultCollapsed>
            <p>body</p>
          </Card>
        ),
        root,
      );
      expect(root.textContent).not.toContain('body');
      click($('h3')?.parentElement?.parentElement ?? null);
      flush(); // the fold shows at the flush after the click
      expect(root.textContent).toContain('body');
      expect(() => setCardCollapsed('targets', true)).not.toThrow();
      dispose();
      expect([...new Set(failures.map((x) => x.op))].sort()).toEqual([...FAILS[name as keyof typeof FAILS]]);
      expect(failures.every((x) => x.key === 'tpg_collapse_targets' && (x.error as Error).message === 'storage denied')).toBe(true);
    });

  for (const [name, storage] of Object.entries(STORAGES))
    it(`CollapsibleSidebar carries on (${name}): it renders, still folds, and the platform is told`, () => {
      // An error nothing catches would stop Solid 2 for the page's life, so the storage's is caught
      // where it's thrown (platform.ts) and handed to the site.
      memory.clear();
      const failures = installed(storage);
      const reported = vi.spyOn(globalThis, 'reportError').mockImplementation(() => {});
      const root = mountIn();
      const dispose = render(
        () => (
          <CollapsibleSidebar storageKey="proximity">
            <p>controls</p>
          </CollapsibleSidebar>
        ),
        root,
      );
      flush(); // the effect that remembers the state runs at the flush
      expect(root.textContent).toContain('controls');
      expect(reported).not.toHaveBeenCalled();
      expect([...new Set(failures.map((x) => x.op))].sort()).toEqual([...FAILS[name as keyof typeof FAILS]]);
      expect(failures.every((x) => x.key === 'tpg_sidebar_proximity' && (x.error as Error).message === 'storage denied')).toBe(true);
      dispose();
      reported.mockRestore();
    });

  it('with no onStorageError, a failure goes to console.error: never nowhere', () => {
    setUiPlatform({ storage: STORAGES['both fail'] });
    const said = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(uiStorage.getItem('k')).toBeNull();
    expect(() => uiStorage.setItem('k', 'v')).not.toThrow();
    expect(said.mock.calls.map(([line]) => line)).toEqual(['@tpg-kit/ui: the storage refused to read "k"', '@tpg-kit/ui: the storage refused to write "k"']);
    said.mockRestore();
  });

  it('CollapsibleSidebar without a storageKey never asks', () => {
    setUiPlatform({ storage: STORAGES['both fail'] });
    const root = mountIn();
    const dispose = render(
      () => (
        <CollapsibleSidebar>
          <p>controls</p>
        </CollapsibleSidebar>
      ),
      root,
    );
    expect(root.textContent).toContain('controls');
    dispose();
  });
});
