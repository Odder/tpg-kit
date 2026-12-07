// The frame's storage notice, in ShellApp (a fresh module graph per test, as frame.test.tsx renders
// it): a storage that refuses a call, through @tpg-kit/ui's own Card and the platform the shell
// installed, shows one notice under the nav, once a session however many calls fail; it can be put
// away; its "Check storage" opens the Settings modal on the Storage tab, once per press (an ask is
// an event: a nav made again later doesn't find an old one and open the modal by itself); and a
// standalone page never has it.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { page, quietWarnings, renderShell, shown, siteWith } from '../shell-app.test-utils';
import { STORAGE_NOTICE } from './StorageNotice';

let shell: Awaited<ReturnType<typeof renderShell>> | null = null;
let diagnostics: () => string[] = () => [];
beforeEach(() => {
  vi.resetModules();
  localStorage.clear();
  diagnostics = quietWarnings();
  Object.defineProperty(window, 'scrollTo', { configurable: true, value: () => {} });
  window.history.replaceState({}, '', '/');
});
afterEach(() => {
  shell?.dispose();
  shell = null;
  expect(diagnostics()).toEqual([]);
  document.body.removeAttribute('style');
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const notices = () => [...document.querySelectorAll('[role="status"]')].filter((n) => n.textContent?.includes("I couldn't save your layout"));
const button = (text: string) => [...document.querySelectorAll('button')].find((b) => b.textContent?.trim() === text) ?? null;
const storageTab = () => document.body.textContent?.includes('Browser storage used') ?? false;
const generalTab = () => document.body.textContent?.includes('Distance Units') ?? false;
const modalOpen = () => document.body.textContent?.includes('Settings are saved automatically') ?? false;

/**
 * ShellApp on a page and a standalone board, with this graph's Solid and @tpg-kit/ui's setCardCollapsed:
 * a write to the storage the shell installed, as a Card makes when it's folded.
 */
async function open(path = '/home') {
  shell = await renderShell(siteWith({ home: page('home'), board: page('board') }), path, shown(path.slice(1)));
  const { flush } = await import('solid-js');
  const { setCardCollapsed } = await import('@tpg-kit/ui');
  return { flush, setCardCollapsed };
}

/** The browser's storage full from here on: every write throws, as a real one does. */
function fillStorage(): void {
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
  });
}

describe('the storage notice', () => {
  it('isn’t there while the storage works', async () => {
    const { flush, setCardCollapsed } = await open();
    setCardCollapsed('card-a', true);
    expect(localStorage.getItem('tpg_collapse_card-a')).toBe('true');
    flush();
    expect(notices()).toHaveLength(0);
  });

  it('shows once a write fails, under the nav, saying what the owner asked it to say; once for many failures', async () => {
    const { flush, setCardCollapsed } = await open();
    fillStorage();
    setCardCollapsed('card-a', true);
    flush();
    expect(notices()).toHaveLength(1);
    const notice = notices()[0] as HTMLElement;
    expect(notice.textContent).toBe(`${STORAGE_NOTICE} Check storage`);
    expect(STORAGE_NOTICE).toBe(
      "I couldn't save your layout in this browser. Its storage is full or blocked, so things like folded panels won't be remembered. Everything else still works.",
    );
    // Straight after the nav, before the page's area.
    expect(notice.previousElementSibling?.tagName).toBe('NAV');
    expect(notice.nextElementSibling?.tagName).toBe('MAIN');
    expect(notice.querySelector('[aria-label="Dismiss"]')).not.toBeNull();
    setCardCollapsed('card-b', true);
    setCardCollapsed('card-c', false);
    flush();
    expect(notices()).toHaveLength(1);
  });

  it('is put away by Dismiss, for the session: a later failure doesn’t bring it back', async () => {
    const { flush, setCardCollapsed } = await open();
    fillStorage();
    setCardCollapsed('card-a', true);
    flush();
    (document.querySelector('[role="status"] [aria-label="Dismiss"]') as HTMLElement).click();
    flush();
    expect(notices()).toHaveLength(0);
    setCardCollapsed('card-b', true);
    flush();
    expect(notices()).toHaveLength(0);
    // Nothing was stored to remember it by: storage is what's broken.
    expect(localStorage.length).toBe(0);
  });

  it('“Check storage” opens the Settings modal on its Storage tab, each time it’s asked', async () => {
    const { flush, setCardCollapsed } = await open();
    fillStorage();
    setCardCollapsed('card-a', true);
    flush();
    expect(modalOpen()).toBe(false);
    button('Check storage')?.click();
    await vi.waitFor(() => expect(modalOpen()).toBe(true));
    expect(storageTab()).toBe(true);
    expect(generalTab()).toBe(false);
    // The person looks at General and closes the modal; asking again shows Storage again.
    button('General')?.click();
    flush();
    expect(generalTab()).toBe(true);
    (document.querySelector('h2 + button') as HTMLElement).click();
    flush();
    expect(modalOpen()).toBe(false);
    button('Check storage')?.click();
    flush();
    expect(modalOpen()).toBe(true);
    expect(storageTab()).toBe(true);
    // The nav's own Settings button leaves the tab where it is.
    (document.querySelector('h2 + button') as HTMLElement).click();
    flush();
    (document.querySelector('nav button[title="Settings"]') as HTMLElement).click();
    flush();
    expect(modalOpen()).toBe(true);
    expect(storageTab()).toBe(true);
  });

  it('“Check storage” opens the modal once: closed, it stays closed when the nav is made again, back from a standalone page', async () => {
    const { flush, setCardCollapsed } = await open();
    fillStorage();
    setCardCollapsed('card-a', true);
    flush();
    button('Check storage')?.click();
    await vi.waitFor(() => expect(modalOpen()).toBe(true));
    expect(document.body.style.overflow).toBe('hidden');
    (document.querySelector('h2 + button') as HTMLElement).click();
    await vi.waitFor(() => expect(modalOpen()).toBe(false));
    expect(document.body.style.overflow).toBe('');
    // A standalone page has no nav; Back makes the nav anew.
    window.history.pushState({}, '', '/board');
    window.dispatchEvent(new PopStateEvent('popstate'));
    await vi.waitFor(() => expect(shown('board')()).toBe(true));
    expect(document.querySelector('nav')).toBeNull();
    window.history.back();
    await vi.waitFor(() => expect(shown('home')()).toBe(true));
    flush();
    expect(document.querySelector('nav')).not.toBeNull();
    expect(modalOpen()).toBe(false);
    expect(document.body.style.overflow).toBe('');
    // The ask was taken, not kept: the new nav's Settings button opens the modal where a new one starts.
    (document.querySelector('nav button[title="Settings"]') as HTMLElement).click();
    await vi.waitFor(() => expect(modalOpen()).toBe(true));
    expect(generalTab()).toBe(true);
    expect(storageTab()).toBe(false);
    (document.querySelector('h2 + button') as HTMLElement).click();
    await vi.waitFor(() => expect(modalOpen()).toBe(false));
    // And the notice, still there, asks again: Storage, once more.
    expect(notices()).toHaveLength(1);
    button('Check storage')?.click();
    await vi.waitFor(() => expect(modalOpen()).toBe(true));
    expect(storageTab()).toBe(true);
    (document.querySelector('h2 + button') as HTMLElement).click();
    await vi.waitFor(() => expect(modalOpen()).toBe(false));
    button('Check storage')?.click();
    await vi.waitFor(() => expect(modalOpen()).toBe(true));
    expect(storageTab()).toBe(true);
  });

  it('isn’t on a standalone page, and is there again on the next page that isn’t', async () => {
    const { flush, setCardCollapsed } = await open('/board');
    fillStorage();
    setCardCollapsed('card-a', true);
    flush();
    expect(document.querySelector('nav')).toBeNull();
    expect(notices()).toHaveLength(0);
    window.history.pushState({}, '', '/home');
    window.dispatchEvent(new PopStateEvent('popstate'));
    await vi.waitFor(() => expect(shown('home')()).toBe(true));
    expect(notices()).toHaveLength(1);
  });

  it('shows where the browser hands no storage over at all: a Card that mounts and asks is what’s reported', async () => {
    const blocked = new DOMException('The operation is insecure.', 'SecurityError');
    const real = Object.getOwnPropertyDescriptor(globalThis, 'localStorage') as PropertyDescriptor;
    // While the platform is installed, the browser refuses to hand localStorage over (site data blocked).
    let refuse = false;
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      get() {
        if (refuse) throw blocked;
        return real.get ? real.get.call(globalThis) : real.value;
      },
    });
    try {
      let installs = 0;
      vi.doMock('../platform', async (orig) => {
        const platform = await orig<typeof import('../platform')>();
        return {
          ...platform,
          installPlatform: (...args: Parameters<typeof platform.installPlatform>) => {
            installs++;
            refuse = true;
            try {
              return platform.installPlatform(...args);
            } finally {
              refuse = false;
            }
          },
        };
      });
      // The page is a real Card that remembers its state: it reads the storage as it mounts, inside
      // its own computation, which is where the report is written from.
      const solid = await import('solid-js');
      const { insert } = await import('@solidjs/web');
      const { Card } = await import('@tpg-kit/ui');
      const CardPage = () => {
        const root = document.createElement('div');
        root.dataset.page = 'home';
        insert(root, () => solid.createComponent(Card, { title: 'A card', collapsible: true, storageKey: 'card-a', children: 'inside' }));
        return root;
      };
      shell = await renderShell(siteWith({ home: CardPage }), '/home', shown('home'));
      expect(installs).toBe(1);
      solid.flush();
      expect(document.body.textContent).toContain('A card');
      expect(notices()).toHaveLength(1);
    } finally {
      vi.doUnmock('../platform');
      Object.defineProperty(globalThis, 'localStorage', real);
    }
  });
});
