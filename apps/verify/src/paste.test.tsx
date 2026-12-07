// @vitest-environment jsdom
// A text with a contract's first fields that isn't one, pasted or read by its code. Solid 1 threw out
// of the write, into loadPasted's catch (or the read's), and the page said so; on Solid 2 the page
// renders after the handler returns, where a throw with nothing to catch it stops every update for
// good. So the text is worked out before it is taken (@tpg-kit/fairdraw's workOutContract): the page
// says what's wrong, keeps the paste box, and goes on working.
//
// The first import puts the file under the shared check of Solid's diagnostics (a test during which
// Solid reports a warning or an error fails: tooling/vitest/README.md), which a file that sets jsdom
// up for itself is under only once it loads that setup.
import '../../../tooling/vitest/jsdom.test-utils';
import { render } from '@solidjs/web';
import { flush } from 'solid-js';
import { afterEach, expect, it, vi } from 'vitest';
import { OfflineVerify } from './OfflineVerify';

/** A contract's first fields (what the paste's first look asks for) and nothing else. */
const NEARLY = { generation: {}, target: { drawTimeUtc: '2030-01-01T00:00:00Z' } };

vi.mock('./stored-draws', () => ({ getContract: async (code: string) => (code === 'Nearly1' ? NEARLY : null) }));

let dispose = () => {};
afterEach(() => {
  dispose();
  document.body.replaceChildren();
  history.replaceState(null, '', '/');
  vi.restoreAllMocks();
});

const open = (path: string) => {
  history.replaceState(null, '', path);
  const root = document.createElement('div');
  document.body.append(root);
  dispose = render(() => <OfflineVerify />, root);
  flush();
};
const paste = (text: string) => {
  const box = document.querySelector('textarea')!;
  box.value = text;
  box.dispatchEvent(new Event('input', { bubbles: true }));
  flush();
  [...document.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Load contract')!.click();
  flush();
};
const alertText = () => document.querySelector('.text-accent-red')?.textContent ?? '';

it('refuses a paste with a contract’s first fields and nothing else, says why, and goes on working', () => {
  const errors = vi.spyOn(console, 'error');
  open('/verify.html');

  paste(JSON.stringify(NEARLY));
  expect(alertText()).toMatch(/^Invalid contract JSON: /);
  // the paste box is still there: the text wasn't taken as a contract
  expect(document.querySelector('textarea')).not.toBeNull();

  // and the page still updates: another paste gets its own message
  paste('not a contract');
  expect(alertText()).toMatch(/^Invalid contract JSON: Unexpected token/);
  paste('{"v":1}');
  expect(alertText()).toBe('Invalid contract JSON: Not a Fair Draw contract.');

  expect(errors).not.toHaveBeenCalled();
});

it('says it couldn’t load a stored draw that isn’t a contract, and goes on working', async () => {
  const errors = vi.spyOn(console, 'error');
  open('/verify.html?c=Nearly1');
  await vi.waitFor(() => expect(alertText()).toMatch(/^Couldn't load the draw: /));

  paste('{"v":1}');
  expect(alertText()).toBe('Invalid contract JSON: Not a Fair Draw contract.');
  expect(errors).not.toHaveBeenCalled();
});
