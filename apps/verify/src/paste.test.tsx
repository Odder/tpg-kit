// @vitest-environment jsdom
// Something that isn't a contract where the file expects one: pasted, read by its code, baked into the
// file, or carried in its link. A contract's first fields alone (what the first look asks for) pass
// that look and fail when the page works the rest out. Solid 1 threw out of the write, into
// loadPasted's catch (or the read's), and the page said so; on Solid 2 the page renders after the
// handler returns, where a throw with nothing to catch it stops every update for good. And a baked-in
// draw or a link's was taken as it came, so the page threw as it first rendered: a blank page, in a
// file people download and keep. So each is worked out before it is taken (@tpg-kit/fairdraw's
// workOutContract): the page says what's wrong, keeps the paste box, and goes on working.
//
// And a paste while a code's draw is still on its way: the paste is the newer question, so what the
// code's read answers after it (a draw, none, a failure) doesn't land.
//
// The first import puts the file under the shared check of Solid's diagnostics (a test during which
// Solid reports a warning or an error fails: tooling/vitest/README.md), which a file that sets jsdom
// up for itself is under only once it loads that setup.
import '../../../tooling/vitest/jsdom.test-utils';
import { render } from '@solidjs/web';
import { flush } from 'solid-js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { OfflineVerify } from './OfflineVerify';
import { contract, FUTURE, gen } from './offline.proofs.test-utils';

/** A contract's first fields (what the paste's first look asks for) and nothing else. */
const NEARLY = { generation: {}, target: { drawTimeUtc: '2030-01-01T00:00:00Z' } };

/** A real contract, its draw still to come: the page shows its countdown and asks nobody anything. */
const GOOD = contract('tpg-gen.v4', { drawTimeUtc: FUTURE, seed: 'synthetic offline round 2', generation: gen({}) });

/** The reads a test holds back, by code, until it lets them answer. */
const reads = vi.hoisted(() => ({ held: new Map<string, { wait: Promise<void>; go: () => void }>() }));

// The stored draws by their codes (the factory's function reads the two fixtures when it's called).
// Down1's read fails.
vi.mock('./stored-draws', () => ({
  getContract: async (code: string) => {
    await reads.held.get(code)?.wait;
    if (code === 'Down1') throw new Error('503: the Worker is down');
    return code === 'Nearly1' ? NEARLY : code === 'Good1' ? GOOD : null;
  },
}));

let dispose = () => {};
afterEach(() => {
  for (const h of reads.held.values()) h.go();
  reads.held.clear();
  dispose();
  document.getElementById('fairdraw-contract')?.remove();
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
/** The file's own placeholder, as a verify page fills it at download (`null` in a file nobody filled). */
const bake = (text: string) => {
  const placeholder = document.createElement('script');
  placeholder.id = 'fairdraw-contract';
  placeholder.type = 'application/json';
  placeholder.textContent = text;
  document.head.append(placeholder);
};
/** The file's link form: `#contract=<base64>`, UTF-8 inside base64 as its reader expects. */
const link = (value: unknown) => `/verify.html#contract=${btoa(unescape(encodeURIComponent(JSON.stringify(value))))}`;
/** The page shows a draw: its countdown, and no paste box. */
const showsTheDraw = () => (document.body.textContent?.includes('Draw locked · fires in') ?? false) && document.querySelector('textarea') === null;
/** The paste box is up with the page's line for what wasn't a contract, and the page still answers: another paste gets its own line. */
const fellToThePasteBox = (line: RegExp | string) => {
  if (typeof line === 'string') expect(alertText()).toBe(line);
  else expect(alertText()).toMatch(line);
  expect(document.querySelector('textarea')).not.toBeNull();
  paste('{"v":1}');
  expect(alertText()).toBe('Invalid contract JSON: Not a Fair Draw contract.');
  paste(JSON.stringify(GOOD));
  expect(alertText()).toBe('');
  expect(showsTheDraw()).toBe(true);
};
const NOT_ONE = 'Invalid contract JSON: Not a Fair Draw contract.';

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

describe('a link whose contract isn’t one', () => {
  for (const [what, value, line] of [
    ['{}', {}, NOT_ONE],
    ['5', 5, NOT_ONE],
    ['null', null, NOT_ONE],
    ['a contract’s first fields and nothing else', NEARLY, /^Invalid contract JSON: /],
  ] as const)
    it(`${what}: the paste box with the page’s line, not a blank page, and the page goes on working`, () => {
      const errors = vi.spyOn(console, 'error');
      open(link(value));
      fellToThePasteBox(line);
      expect(errors).not.toHaveBeenCalled();
    });

  it('text that is no base64, and base64 that is no JSON: the same', () => {
    const errors = vi.spyOn(console, 'error');
    open('/verify.html#contract=%%%');
    fellToThePasteBox(/^Invalid contract JSON: /);
    dispose();
    document.body.replaceChildren();
    open(`/verify.html#contract=${btoa('{ not json')}`);
    fellToThePasteBox(/^Invalid contract JSON: /);
    expect(errors).not.toHaveBeenCalled();
  });
});

describe('a baked-in draw that isn’t a contract', () => {
  for (const [what, text, line] of [
    ['a contract’s first fields and nothing else', JSON.stringify(NEARLY), /^Invalid contract JSON: /],
    ['{}', '{}', NOT_ONE],
    ['5', '5', NOT_ONE],
    ['text that is no JSON', '{ not json', /^Invalid contract JSON: /],
  ] as const)
    it(`${what}: the paste box with the page’s line, not a blank page, and the page goes on working`, () => {
      const errors = vi.spyOn(console, 'error');
      bake(text);
      open('/verify.html');
      fellToThePasteBox(line);
      expect(errors).not.toHaveBeenCalled();
    });

  it('leaves the link its turn: a good contract there is the draw, with no line about the file', () => {
    bake(JSON.stringify(NEARLY));
    open(link(GOOD));
    expect(showsTheDraw()).toBe(true);
    expect(alertText()).toBe('');
  });

  it('leaves the code its turn: the line goes once the stored draw has loaded', async () => {
    bake(JSON.stringify(NEARLY));
    open('/verify.html?c=Good1');
    expect(alertText()).toMatch(/^Invalid contract JSON: /);
    await vi.waitFor(() => expect(showsTheDraw()).toBe(true));
    expect(alertText()).toBe('');
  });
});

describe('a file as it should be', () => {
  it('nobody filled (its placeholder is null), no link: the paste box and no line', () => {
    bake('null');
    open('/verify.html');
    expect(document.querySelector('textarea')).not.toBeNull();
    expect(alertText()).toBe('');
  });

  it('a baked-in contract is the draw, and wins over a link that isn’t one', () => {
    bake(JSON.stringify(GOOD));
    open(link({}));
    expect(showsTheDraw()).toBe(true);
    expect(alertText()).toBe('');
  });
});

describe('a paste while a code’s draw is on its way', () => {
  /** Another draw still to come, to paste. */
  const PASTED = contract('tpg-gen.v4', { drawTimeUtc: FUTURE, seed: 'synthetic offline round 4', generation: gen({}) });
  /** Whose note the page shows, and its line. */
  const shown = () => ({
    notes: [GOOD, PASTED].filter((c) => document.body.textContent?.includes(`Draw note: ${c.seed}`)).map((c) => c.seed),
    line: alertText(),
  });
  const turns = async (n: number) => {
    for (let i = 0; i < n; i++) await new Promise((r) => setTimeout(r, 0));
    flush();
  };
  /** Holds the reads of `code` until the returned function lets them answer. */
  const hold = (code: string) => {
    let go = () => {};
    const wait = new Promise<void>((r) => {
      go = r;
    });
    reads.held.set(code, { wait, go });
    return go;
  };

  for (const [code, what] of [
    ['Good1', 'a draw'],
    ['Nope1', 'no such draw'],
    ['Down1', 'a read that fails'],
  ] as const)
    it(`is the newer question: the code’s answer (${what}), landing after it, takes nothing from it`, async () => {
      const errors = vi.spyOn(console, 'error');
      const go = hold(code);
      open(`/verify.html?c=${code}`);
      paste(JSON.stringify(PASTED));
      expect(showsTheDraw()).toBe(true);
      expect(shown()).toEqual({ notes: [PASTED.seed], line: '' });

      go();
      await turns(10);
      expect(shown()).toEqual({ notes: [PASTED.seed], line: '' });
      expect(showsTheDraw()).toBe(true);
      expect(errors).not.toHaveBeenCalled();
    });

  it('a paste the page refuses asks nothing: the code’s draw lands when it comes, and the refusal’s line goes', async () => {
    const go = hold('Good1');
    open('/verify.html?c=Good1');
    paste('{"v":1}');
    expect(alertText()).toBe(NOT_ONE);
    go();
    await vi.waitFor(() => expect(showsTheDraw()).toBe(true));
    expect(shown()).toEqual({ notes: [GOOD.seed], line: '' });
  });
});
