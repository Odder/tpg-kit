// The index while its entries load, and when they can't. Its one request (`loadAll`, ./entries) is
// held here until a test lets it answer or fail. Loading, the page says so under its boundary, with its
// search already up; then the list, and the page is ready. A load that fails is the page's own line
// ("I couldn't load the entries: …"), with the page marked failed and its search still up: answered
// as a value, the failure never reaches the <Errored> standing in for the shell's notice here.
import { createRouter, memoryHistory } from '@solidjs/router';
import type { GalleryEntry } from '@tpg-kit/ui';
import { render } from '@solidjs/web';
import { Errored, flush } from 'solid-js';
import { afterEach, expect, it, vi } from 'vitest';
import type { PackageEntries } from './entries';

/** The index's request, as a test hands it out: it answers or fails when the test says. */
const request = vi.hoisted(() => ({ answer: (_: PackageEntries[]) => {}, fail: (_: unknown) => {} }));
vi.mock('./entries', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./entries')>()),
  loadAll: () =>
    new Promise<PackageEntries[]>((answer, fail) => {
      request.answer = answer;
      request.fail = fail;
    }),
}));

const { default: GalleryIndex } = await import('./GalleryIndex');

const SMOKE: GalleryEntry = {
  id: 'ui/smoke',
  title: 'Smoke',
  covers: [],
  frame: 'block',
  states: [{ id: 'plain', title: 'plain', render: () => <p>Hello</p> }],
};

const html = document.documentElement;
let dispose = () => {};
afterEach(() => {
  dispose();
  dispose = () => {};
  document.body.replaceChildren();
  for (const a of ['data-gallery-ready', 'data-gallery-error']) html.removeAttribute(a);
  delete window.__gallery;
});

/** The index at /gallery in a router of its own, under a boundary standing in for the shell's. */
function open(): HTMLElement {
  const root = document.createElement('div');
  document.body.append(root);
  const Router = createRouter({ routes: [{ path: '/gallery', component: GalleryIndex }], history: memoryHistory('/gallery') });
  dispose = render(() => <Router>{(p) => <Errored fallback={(error) => <p data-shell-notice>{String(error())}</p>}>{p.children}</Errored>}</Router>, root);
  flush();
  return root;
}
async function settled(): Promise<void> {
  for (let i = 0; i < 200 && !html.hasAttribute('data-gallery-ready') && !html.hasAttribute('data-gallery-error'); i++)
    await new Promise((r) => setTimeout(r, 0));
  flush();
}
const search = (root: HTMLElement) => root.querySelector('input[type="search"]');

it('says it is loading the entries while they load, with its search up, then lists them and is ready', async () => {
  const root = open();
  expect(root.textContent).toContain('Loading the entries…');
  expect(search(root)).not.toBeNull();
  expect(root.querySelectorAll('h2')).toHaveLength(0);
  expect(html.hasAttribute('data-gallery-ready')).toBe(false);

  request.answer([{ pkg: 'ui', entries: [SMOKE] }]);
  await settled();
  expect(root.textContent).not.toContain('Loading the entries…');
  expect([...root.querySelectorAll('h2')].map((h) => h.textContent)).toEqual(['@tpg-kit/ui']);
  expect(root.textContent).toContain('1 entry, 1 state.');
  expect(html.hasAttribute('data-gallery-ready')).toBe(true);
});

it('says it couldn’t load the entries, in its own words, when they fail: the page marked failed, not the shell’s notice', async () => {
  const root = open();
  request.fail(new Error('no entries today'));
  await settled();
  expect(root.querySelector('[data-shell-notice]')).toBeNull();
  expect(root.querySelector('p.text-accent-red')?.textContent).toBe("I couldn't load the entries: Error: no entries today");
  expect(root.textContent).not.toContain('Loading the entries…');
  expect(search(root)).not.toBeNull();
  expect(html.getAttribute('data-gallery-error')).toBe('no entries today');
  expect(html.hasAttribute('data-gallery-ready')).toBe(false);
});
