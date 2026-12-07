// The frame's last boundary, in ShellApp (a fresh module graph per test, as frame.test.tsx renders
// it). The nav, the user menu, the storage notice and the Settings modal sit outside the page's area,
// so the page's <Errored> (page-error.test.ts) can't catch what they throw, and on Solid 2 an error
// nobody caught stops every update for good ([REACTIVITY_HALTED]): a blank page, or one that looks
// alive and answers nothing. The boundary around the whole frame shows one notice instead, with
// "Reload" (PageError.tsx's FrameError).
//
// What throws here is what a probe found the nav can't read: a stored session of the wrong shape (a
// name that isn't text, a server list that isn't a list). Storage is other people's data by the time
// it's read back.
import { afterEach, beforeEach, describe, expect, it, type MockInstance, vi } from 'vitest';
import { quietWarnings, renderShell, shown, siteWith } from '../shell-app.test-utils';
import type { SiteConfig } from '../types';
import { FRAME_ERROR_ADVICE, FRAME_ERROR_HEADING, PAGE_ERROR_HEADING } from './PageError';

let shell: Awaited<ReturnType<typeof renderShell>> | null = null;
let diagnostics: () => string[] = () => [];
let errors: MockInstance<(...args: unknown[]) => void>;

beforeEach(() => {
  vi.resetModules();
  localStorage.clear();
  diagnostics = quietWarnings();
  errors = vi.spyOn(console, 'error').mockImplementation(() => {});
  Object.defineProperty(window, 'scrollTo', { configurable: true, value: () => {} });
  window.history.replaceState({}, '', '/');
});
afterEach(() => {
  shell?.dispose();
  shell = null;
  document.body.removeAttribute('style');
  // No Solid diagnostic went by under the silenced console.warn, and Solid never stopped.
  expect(diagnostics()).toEqual([]);
  expect(logged().filter((line) => line.includes('REACTIVITY_HALTED'))).toEqual([]);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const el = (name: string, text = '') => {
  const p = document.createElement('p');
  p.dataset.page = name;
  p.textContent = text;
  return p;
};
const lazily = (Page: () => Node) => () => Promise.resolve({ default: Page as never });
const site = (bad: () => Node = () => el('bad', 'the bad page')): SiteConfig =>
  siteWith(
    {},
    {
      home: '/one',
      nav: [{ id: 'a', label: 'A', color: 'accent-purple' }],
      tools: [
        {
          id: 'probe',
          title: 'Probe',
          description: 'Probe pages.',
          status: 'stable',
          section: 'a',
          routes: [
            { path: '/one', component: lazily(() => el('one', 'the one page')), nav: { label: 'One' } },
            { path: '/bad', component: lazily(bad), nav: { label: 'Bad' } },
          ],
        },
      ],
    },
  );
/** A stored session, with what the case gets wrong. */
const session = (wrong: object) =>
  JSON.stringify({
    token: 'a1',
    user: { discord_id: '42', username: 'player-a', global_name: 'Player A', avatar: null },
    refreshToken: 'r1',
    expiresAt: Date.now() + 7 * 24 * 3600_000,
    guilds: [],
    guildsFetchedAt: Date.now(),
    ...wrong,
  });

const logged = () => errors.mock.calls.map((call) => call.map(String).join(' '));
const said = () => errors.mock.calls.filter((call) => String(call[0]).startsWith('[shell] The frame threw')).map((call) => (call[1] as Error).message);
const notice = () => document.querySelector('[role="alert"]') as HTMLElement | null;
const frameNotice = () => (notice()?.querySelector('h2')?.textContent === FRAME_ERROR_HEADING ? notice() : null);

/** Press "Reload" with the browser's reload counted instead of run. */
function pressReload(): number {
  let reloads = 0;
  const real = Object.getOwnPropertyDescriptor(globalThis, 'location') as PropertyDescriptor;
  Object.defineProperty(globalThis, 'location', { configurable: true, get: () => ({ reload: () => reloads++ }) });
  try {
    ([...(notice()?.querySelectorAll('button') ?? [])].find((b) => b.textContent?.trim() === 'Reload') as HTMLElement).click();
  } finally {
    Object.defineProperty(globalThis, 'location', real);
  }
  return reloads;
}

describe('something outside the page’s area throws, with nothing to catch it', () => {
  it('as the nav first renders (a stored name that isn’t text): the notice instead of a blank page, and “Reload” reloads', async () => {
    localStorage.setItem('tpg_community_session', session({ user: { discord_id: '42', username: 5, global_name: null, avatar: null } }));
    shell = await renderShell(site(), '/one', () => frameNotice() !== null);
    // The notice, word for word, in place of the nav and the page.
    const n = frameNotice() as HTMLElement;
    expect(n.querySelector('h2')?.textContent).toBe('The site ran into an error and stopped.');
    expect(n.querySelector('p')?.textContent).toBe('Reload the page to get it going again.');
    expect([FRAME_ERROR_HEADING, FRAME_ERROR_ADVICE]).toEqual(['The site ran into an error and stopped.', 'Reload the page to get it going again.']);
    expect([...n.querySelectorAll('button')].map((b) => b.textContent?.trim())).toEqual(['Reload']);
    const details = n.querySelector('details') as HTMLDetailsElement;
    expect(details.open).toBe(false);
    expect(details.querySelector('summary')?.textContent).toBe('Details');
    expect(details.querySelector('pre')?.textContent).toContain('charAt is not a function');
    expect(document.querySelector('nav')).toBeNull();
    expect(document.querySelector('main')).toBeNull();
    expect(shell.container.textContent).toBe(n.textContent);
    // The inset the nav would have carried.
    expect(n.parentElement?.className).toBe('h-full pt-safe');
    // Said on the console, once, with the error itself.
    expect(said()).toHaveLength(1);
    expect(said()[0]).toContain('charAt is not a function');
    expect(pressReload()).toBe(1);
  });

  it('in a later update (the user menu opening over a stored server list that isn’t a list): the notice, not a page that looks alive and answers nothing', async () => {
    localStorage.setItem('tpg_community_session', session({ guilds: { a: 1 } }));
    shell = await renderShell(site(), '/one', shown('one'));
    expect(notice()).toBeNull();
    (document.querySelector('[title="Player A"]') as HTMLElement).click();
    await vi.waitFor(() => expect(frameNotice()).not.toBeNull());
    expect(document.querySelector('nav')).toBeNull();
    expect(shown('one')()).toBe(false);
    expect(frameNotice()?.querySelector('pre')?.textContent).toContain('map is not a function');
    expect(said()).toHaveLength(1);
  });

  it('a page that throws stays the page’s: its own notice under a nav that works, and no word from the frame', async () => {
    shell = await renderShell(
      site(() => {
        throw new Error('the page');
      }),
      '/bad',
      () => notice() !== null,
    );
    expect(notice()?.querySelector('h2')?.textContent).toBe(PAGE_ERROR_HEADING);
    expect(notice()?.closest('main')).not.toBeNull();
    expect(document.querySelector('nav')).not.toBeNull();
    expect(said()).toEqual([]);
  });
});
