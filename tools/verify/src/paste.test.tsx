// A text with a contract's first fields that isn't one, pasted or read by its code. Solid 1 threw out
// of the write, into loadPasted's catch (or the read's), and the page said so in its own words; on
// Solid 2 the page renders after the handler returns, and the same throw ended in the shell's error
// notice ("This page ran into an error and stopped."). So the text is worked out before it is taken
// (@tpg-kit/fairdraw's workOutContract): the page says what's wrong, keeps the paste box, and goes on
// working. The page is mounted under an <Errored>, as the shell mounts it: nothing may reach it.
import { createRouter, memoryHistory } from '@solidjs/router';
import { render } from '@solidjs/web';
import { Errored, flush } from 'solid-js';
import { afterEach, expect, it, vi } from 'vitest';
import { Verify } from './Verify';

/** A contract's first fields (what the paste's first look asks for) and nothing else. */
const NEARLY = { generation: {}, target: { drawTimeUtc: '2030-01-01T00:00:00Z' } };

vi.mock('@tpg-kit/shell/api', () => ({
  siteApi: () => ({ fairdraw: { get: async (code: string) => (code === 'Nearly1' ? NEARLY : null) } }),
  siteFetch: () => (url: string) => globalThis.fetch(url),
}));
vi.mock('@tpg-kit/shell', () => ({ installedSite: () => ({ platform: { dataUrl: '/data/' } }), boundariesUrlFor: () => '/data/countries-10m.geojson' }));
vi.mock('@tpg-kit/map', async (importOriginal) => ({ ...(await importOriginal<object>()), ...(await import('./map-probe.test-utils')) }));

let dispose = () => {};
afterEach(() => {
  dispose();
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

/** The page at `path`, under a boundary standing in for the shell's. */
const open = (path: string) => {
  const Router = createRouter({ routes: [{ path: '*all', component: () => null }], history: memoryHistory(path) });
  const root = document.createElement('div');
  document.body.append(root);
  dispose = render(
    () => (
      <Router>
        {() => (
          <Errored fallback={(error) => <p data-shell-notice>{String((error() as Error)?.message ?? error())}</p>}>
            <Verify />
          </Errored>
        )}
      </Router>
    ),
    root,
  );
  flush();
};
const button = (label: string) => [...document.querySelectorAll('button')].find((b) => b.textContent?.trim() === label) as HTMLButtonElement;
const paste = (text: string) => {
  const box = document.querySelector('textarea') as HTMLTextAreaElement;
  box.value = text;
  box.dispatchEvent(new Event('input', { bubbles: true }));
  flush();
  button('Load contract').click();
  flush();
};
const said = () => document.querySelector('.text-accent-red')?.textContent ?? '';
const shellNotice = () => document.querySelector('[data-shell-notice]')?.textContent ?? null;

it('refuses a paste with a contract’s first fields and nothing else in its own words, and goes on working', () => {
  const errors = vi.spyOn(console, 'error');
  open('/verify');
  button('Paste a draw contract').click();
  flush();

  paste(JSON.stringify(NEARLY));
  expect(said()).toMatch(/^Invalid contract JSON: /);
  expect(shellNotice()).toBeNull();
  // the paste box is still there: the text wasn't taken as a contract
  expect(document.querySelector('textarea')).not.toBeNull();

  // and the page still updates: another paste gets its own message
  paste('not a contract');
  expect(said()).toMatch(/^Invalid contract JSON: Unexpected token/);
  paste('{"v":1}');
  expect(said()).toBe('Invalid contract JSON: Not a Fair Draw contract.');

  expect(shellNotice()).toBeNull();
  expect(errors).not.toHaveBeenCalled();
});

it('says it couldn’t load a stored draw that isn’t a contract, and goes on working', async () => {
  const errors = vi.spyOn(console, 'error');
  open('/verify?c=Nearly1');
  await vi.waitFor(() => expect(`${said()}${shellNotice() ?? ''}`).not.toBe(''));
  expect(said()).toMatch(/^Couldn't load the draw: /);
  expect(shellNotice()).toBeNull();

  button('Paste a draw contract').click();
  flush();
  paste('{"v":1}');
  expect(said()).toBe('Invalid contract JSON: Not a Fair Draw contract.');
  expect(errors).not.toHaveBeenCalled();
});
