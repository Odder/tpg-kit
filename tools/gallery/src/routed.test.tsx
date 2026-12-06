// A state with a router of its own, on the solo page, in the gallery's own site. The shell's Nav
// entry (@tpg-kit/shell/gallery) shows the nav at an address through a memory router, and the solo
// page is itself a page of the site's router (ShellApp's). Two routers on one page:
// - the state is mounted in a Solid root of its own, so its router isn't inside the page's, and
//   @solidjs/router's "Mounting a router inside another router" warning doesn't come;
// - a link of the demo moves the demo's router, and the page stays at the state's address (each
//   router listens for link clicks on the document, and the page's, mounted first, would take them);
// - leaving the page unmounts the state's root: its router's listeners go with it.
// The site is the gallery's (apps/gallery): the mock backend, the shell's demo nav and pages, and
// this tool. Nothing reaches a network (the mock answers from memory).
import { defineSite, ShellApp } from '@tpg-kit/shell';
import { DEMO_NAV, DEMO_TOOLS } from '@tpg-kit/shell/gallery';
import { render } from '@solidjs/web';
import { flush } from 'solid-js';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import tool from './tool';

const STATE = '/gallery/shell/nav/signed-out';
const html = document.documentElement;

/** The listeners on the document for link clicks, as they come and go: each router has one. */
const clickListeners = new Set<EventListenerOrEventListenerObject>();
const warnings: string[] = [];
const errors: string[] = [];
let dispose = () => {};

const SETTLE_MS = 90_000;
async function until(ready: () => boolean, what: string): Promise<void> {
  const started = Date.now();
  while (!ready()) {
    if (Date.now() - started > SETTLE_MS) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 10));
  }
}

beforeAll(async () => {
  vi.spyOn(console, 'warn').mockImplementation((...args: unknown[]) => void warnings.push(args.map(String).join(' ')));
  vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => void errors.push(args.map(String).join(' ')));
  vi.stubGlobal(
    'fetch',
    vi.fn(() => Promise.resolve(new Response('', { status: 503 }))),
  );
  // The router scrolls to the top at each navigation; jsdom has no scrolling (it says so on stderr).
  window.scrollTo = () => {};
  const add = document.addEventListener.bind(document);
  const remove = document.removeEventListener.bind(document);
  vi.spyOn(document, 'addEventListener').mockImplementation((type: string, listener: EventListenerOrEventListenerObject, options?: unknown) => {
    if (type === 'click' && !options) clickListeners.add(listener);
    add(type, listener, options as AddEventListenerOptions);
  });
  vi.spyOn(document, 'removeEventListener').mockImplementation((type: string, listener: EventListenerOrEventListenerObject, options?: unknown) => {
    if (type === 'click' && !options) clickListeners.delete(listener);
    remove(type, listener, options as EventListenerOptions);
  });
  window.history.replaceState({}, '', STATE);
  const site = defineSite({
    name: 'tpg-kit gallery',
    description: "The kit's components in each of their states, for checking them.",
    home: '/gallery',
    backend: { kind: 'mock' },
    nav: DEMO_NAV,
    tools: [tool, ...DEMO_TOOLS],
  });
  const root = document.createElement('div');
  root.id = 'root';
  document.body.append(root);
  const stop = render(() => <ShellApp site={site} />, root);
  dispose = () => {
    stop();
    root.remove();
  };
  await until(() => html.hasAttribute('data-gallery-ready') || html.hasAttribute('data-gallery-error'), 'the state to settle');
});

afterAll(() => {
  dispose();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const frame = () => document.querySelector('[data-gallery-frame]');
/** The demo page's heading: where the demo's router is. */
const demoPage = () => frame()?.querySelector('h1')?.textContent ?? null;
const tab = (path: string) => frame()?.querySelector<HTMLAnchorElement>(`a[href="${path}"]`) ?? null;

describe("the shell's Nav entry on the solo page, in the gallery's site", () => {
  it('shows the nav at its own address, with no router inside the page’s router', () => {
    expect(html.getAttribute('data-gallery-error')).toBeNull();
    expect(location.pathname).toBe(STATE);
    // the demo's router is at the address the state names, and marks its links by it
    expect(demoPage()).toBe('Map');
    expect(tab('/demo/analysis/map')?.getAttribute('aria-current')).toBe('page');
    expect(tab('/demo/analysis/photo')?.hasAttribute('aria-current')).toBe(false);
    expect(warnings.filter((w) => w.includes('Mounting a router inside another router'))).toEqual([]);
    expect(warnings.filter((w) => /^\[[A-Z_]+\]/.test(w))).toEqual([]);
    expect(errors).toEqual([]);
    // two routers on the page, each with its link listener
    expect(clickListeners.size).toBe(2);
  });

  it('a link of the demo moves the demo’s router, and the page stays where it is', () => {
    const photo = tab('/demo/analysis/photo');
    expect(photo).not.toBeNull();
    photo?.click();
    flush();
    expect(demoPage()).toBe('Photo');
    expect(tab('/demo/analysis/photo')?.getAttribute('aria-current')).toBe('page');
    expect(tab('/demo/analysis/map')?.hasAttribute('aria-current')).toBe(false);
    // the page's router heard nothing: the address, the state and its readiness are as they were
    expect(location.pathname).toBe(STATE);
    expect(html.hasAttribute('data-gallery-ready')).toBe(true);
    expect(html.hasAttribute('data-gallery-solo')).toBe(true);
    // a section of the nav too, to its first page
    frame()?.querySelector<HTMLAnchorElement>('a[href="/demo/games"]')?.click();
    flush();
    expect(demoPage()).toBe('Overview');
    expect(location.pathname).toBe(STATE);
    expect(errors).toEqual([]);
  });

  it('leaving the page unmounts the state: its router goes with it', async () => {
    // to one of the site's own pages, as a link the page doesn't own does (the address changes, then popstate)
    window.history.pushState({}, '', '/demo/data/editor');
    window.dispatchEvent(new PopStateEvent('popstate', { state: {} }));
    await until(() => document.querySelector('main h1')?.textContent === 'Editor', "the site's page");
    expect(frame()).toBeNull();
    expect(document.querySelector('[data-gallery-page]')).toBeNull();
    expect(clickListeners.size).toBe(1);
    expect(warnings.filter((w) => /^\[[A-Z_]+\]/.test(w))).toEqual([]);
    expect(errors).toEqual([]);
  });

  it('a link the demo portals out is the demo’s too: the Classic menu', async () => {
    const CLASSIC = '/gallery/shell/nav/classic-menu';
    html.removeAttribute('data-gallery-ready');
    window.history.pushState({}, '', CLASSIC);
    window.dispatchEvent(new PopStateEvent('popstate', { state: {} }));
    await until(() => html.hasAttribute('data-gallery-ready') || html.hasAttribute('data-gallery-error'), 'the state to settle');
    expect(html.getAttribute('data-gallery-error')).toBeNull();
    expect(demoPage()).toBe('Multi');
    // the menu is open (the state's play), outside the frame: a child of <body>
    const single = [...document.querySelectorAll<HTMLAnchorElement>('a[href="/demo/classic/single"]')].find((a) => !frame()?.contains(a));
    expect(single).toBeDefined();
    single?.click();
    flush();
    expect(demoPage()).toBe('Single');
    expect(location.pathname).toBe(CLASSIC);
    expect(warnings.filter((w) => w.includes('Mounting a router inside another router'))).toEqual([]);
    expect(errors).toEqual([]);
  });
});
