// The equivalence cases for the offline verifier: offline.equivalence.test.tsx plays them on the
// verifier, so a case uses only the URL, the document, DOM events and the Kit.
//
// Every proof is synthetic (offline.proofs.test-utils.ts, which the browser check shares): contracts
// built with @tpg-kit/fairdraw's buildContract, pinned to an
// algorithm id, drawn at a time whose drand rounds this file's fake relays answer with made-up
// signatures. One draw under each generation algorithm id, v1 to v5 (packages/fairdraw README), plus one no
// verifier knows.
//
// A case opens the file as a person does: the draw baked into its placeholders, as a verify page's
// download fills them (fill(), the pages' injectJson, on this app's verify.html), or in the link
// (`?c=<code>`, `#contract=<base64>`), or none (the paste). The boundaries draws use the real Natural
// Earth file (@tpg-kit/geodata's), baked in.
//
// The world a case sets up:
// - the stored draws (the Worker's GET /fairdraw/:code), which the Kit's Provide hands the
//   verifier's read: stored-draws.ts (the test's mock). A draw loads when a step lets it (`release`);
// - globalThis.fetch: the four drand relays (up, down, or one disagreeing) and the boundaries file at
//   /data/countries-10m.geojson?v=… (BASE_URL is '/' in the tests), which no case should ask for. Every
//   request is logged, so a case that makes none shows none;
// - navigator.onLine, and a deterministic crypto.getRandomValues for the example draw.
// Each case puts back what it replaced when it unmounts. Date is frozen at CLOCK by the test file.
import { contractRounds, DEFAULT_RELAYS, type FairDrawContract, QUICKNET } from '@tpg-kit/fairdraw';
import type { JSX } from '@solidjs/web';
import { flush, onCleanup } from 'solid-js';
import { $, $$, type Case, click, type Log, type Run, typeInto } from '../../../tooling/vitest/equiv.test-utils';
import {
  ALGO_DRAWS,
  BORDER_DRAWS,
  CIRCLES,
  DRAW,
  fill,
  LINES,
  NATURAL_EARTH,
  placeholderText,
  roundPage,
  signature,
  VERIFY_HTML,
} from './offline.proofs.test-utils';
import { WORLD_OUTLINE_PATH } from './world-outline';

export { ALGO_DRAWS, BORDER_DRAWS, DRAW, injectJson, LINES, roundPage, signature } from './offline.proofs.test-utils';

/** The stored draws, as the side's read reaches them. */
export interface World {
  getContract(code: string): Promise<FairDrawContract | null>;
}

/** The verifier the cases play on. */
export interface Kit {
  // biome-ignore lint/suspicious/noExplicitAny: the component is taken as it is.
  OfflineVerify: (props: any) => JSX.Element;
  /** Puts the world where the side's read reaches it. */
  Provide: (props: { world: World; children: JSX.Element }) => JSX.Element;
}

/** The mock's epoch (2030-03-14T12:00:00Z): Date is frozen here while the cases run. */
export const CLOCK = Date.UTC(2030, 2, 14, 12, 0, 0);

interface Setup {
  /** The file's path and link (`?c=…`, `#contract=…`). */
  path: string;
  /** The file as downloaded (fill()); default: verify.html as built, its placeholders null. */
  file?: string;
  draws?: Record<string, FairDrawContract>;
  /** The Worker can't be read. */
  readFails?: boolean;
  relays?: 'up' | 'down' | 'one disagrees';
  online?: boolean;
}

/** A response as fetch's callers here read it. */
const respond = (status: number, body: string) => ({
  ok: status >= 200 && status < 300,
  status,
  json: async () => JSON.parse(body),
  text: async () => body,
});

const RELAY = /^(https:\/\/[^/]+)\/v2\/chains\/([0-9a-f]+)\/rounds\/(\d+)$/;

/** The case's world: the file's placeholders and link, the draws, fetch, the network state and randomness. Returns what puts them back. */
function install(setup: Setup, log: Log, gate: Promise<void>): { world: World; restore: () => void } {
  const restores: (() => void)[] = [];
  const replace = <T extends object>(target: T, key: PropertyKey, value: unknown) => {
    const own = Object.getOwnPropertyDescriptor(target, key);
    Object.defineProperty(target, key, { configurable: true, writable: true, value });
    restores.push(() => (own ? Object.defineProperty(target, key, own) : delete (target as Record<PropertyKey, unknown>)[key]));
  };

  // The file: its two placeholders as the download left them (in <head>, so the frames stay the page's).
  const file = setup.file ?? VERIFY_HTML;
  for (const id of ['fairdraw-contract', 'fairdraw-dataset']) {
    const text = placeholderText(file, id);
    if (text === null) continue;
    const script = document.createElement('script');
    script.id = id;
    script.type = 'application/json';
    script.textContent = text;
    document.head.append(script);
    restores.push(() => script.remove());
  }
  const before = `${location.pathname}${location.search}${location.hash}`;
  history.replaceState(null, '', setup.path);
  restores.push(() => history.replaceState(null, '', before));

  replace(globalThis, 'fetch', async (input: unknown) => {
    const url = String(input);
    log(`fetch ${url}`);
    const relay = url.match(RELAY);
    if (relay) {
      if (setup.relays === 'down') throw new TypeError('Failed to fetch');
      if (relay[2] !== QUICKNET.chainHash) return respond(404, 'Not found');
      const round = Number(relay[3]);
      const disagrees = setup.relays === 'one disagrees' && relay[1] === DEFAULT_RELAYS[DEFAULT_RELAYS.length - 1];
      return respond(200, JSON.stringify({ round, signature: signature(disagrees ? round + 1_000_000 : round) }));
    }
    if (url.startsWith('/data/countries-10m.geojson?v=')) return respond(200, NATURAL_EARTH());
    throw new TypeError('Failed to fetch');
  });

  const online = setup.online ?? true;
  Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => online });
  restores.push(() => delete (navigator as unknown as Record<string, unknown>).onLine);

  // The example draw's made-up beacons: the same bytes, call after call.
  let calls = 0;
  replace(globalThis.crypto, 'getRandomValues', <T extends ArrayBufferView | null>(array: T): T => {
    const bytes = new Uint8Array((array as unknown as Uint8Array).buffer);
    calls++;
    for (let i = 0; i < bytes.length; i++) bytes[i] = (i * 37 + calls * 101) & 255;
    return array;
  });

  const world: World = {
    async getContract(code) {
      await gate;
      log(`GET /fairdraw/${code}`);
      if (setup.readFails) throw new Error('503 — the Worker is down');
      const c = setup.draws?.[code];
      return c ? structuredClone(c) : null;
    },
  };
  return { world, restore: () => restores.reverse().forEach((r) => r()) };
}

// ─── waiting for the page ───

const tick = () => new Promise<void>((r) => setTimeout(r, 0));
const text = () => document.body.textContent ?? '';
const has = (s: string) => text().includes(s);
/** Nothing running: no spinner (a verification). */
const quiet = () => !$('.animate-spin');

/**
 * Types into the paste box. Solid shows a write at its next flush, and the click that follows in the
 * same step would read the text before it: a person's typing and click are two events, with a
 * flush between them, so the step flushes too.
 */
const type = (value: string) => {
  typeInto($('textarea'), value);
  flush();
};

/** Waits (macrotask by macrotask) until `done`, then a few more, so whatever was already on its way lands. */
async function until(what: string, done: () => boolean): Promise<void> {
  for (let i = 0; i < 4000 && !done(); i++) await tick();
  if (!done()) throw new Error(`the page never got to: ${what}`);
  for (let i = 0; i < 5; i++) await tick();
}

/** The file has settled on a verdict (or on asking for the randomness by hand, or for a draw). */
const settled = () =>
  quiet() &&
  (has('Verified fair') ||
    has("Something doesn't add up") ||
    has('Step 2 — paste what you see') ||
    has('Verify the draw') ||
    has('fires in') ||
    has('Load contract'));

const button = (label: string) => {
  const b = $$('button').find((e) => e.textContent?.trim() === label);
  if (!b) throw new Error(`no button "${label}"`);
  return b;
};

/** What a frame shows for the world outline's path (82 KB in every frame): its own test pins the file byte for byte. */
export const OUTLINE = 'd="[WORLD_OUTLINE_PATH]"';

/**
 * Digit runs of 17 or more (a hex hash, a coordinate's digits) written in groups of six, in every frame
 * and log line: the privacy sweep flags such runs in a golden (D77).
 * And the map's land: the outline's path, when it is this app's WORLD_OUTLINE_PATH exactly, becomes
 * OUTLINE (any other path stays as it is, so the frame differs).
 */
export function grouped(run: Run): Run {
  const g = (s: string) => s.replace(/\d{17,}/g, (m) => m.match(/\d{1,6}/g)!.join(' '));
  const land = `d="${WORLD_OUTLINE_PATH}"`;
  return { frames: run.frames.map((f) => ({ ...f, dom: g(f.dom.replaceAll(land, OUTLINE)) })), log: run.log.map(g), storage: run.storage };
}

/** `#contract=<base64>`: the file's link form, UTF-8 inside base64 as its reader expects. */
const base64 = (c: FairDrawContract) => btoa(unescape(encodeURIComponent(JSON.stringify(c))));

export function cases(k: Kit): Case[] {
  const out: Case[] = [];

  /** A case: the file opened at `setup.path`, over the world; `release` lets a stored draw load. */
  const add = (id: string, setup: Setup, steps: (release: () => void) => Case['steps']) => {
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => {
      release = r;
    });
    out.push({
      id,
      view: (log) => {
        const { world, restore } = install(setup, log, gate);
        onCleanup(restore);
        return (
          <k.Provide world={world}>
            <k.OfflineVerify />
          </k.Provide>
        );
      },
      steps: steps(() => release()),
    });
  };
  const settle = (what = 'a verdict', done = settled) => ({
    name: 'the file settles',
    act: async () => {
      await until(what, done);
    },
  });
  const load = (release: () => void, what = 'a verdict', done = settled) => ({
    name: 'the draw loads',
    act: async () => {
      release();
      await until(what, done);
    },
  });
  const verifyWith = (label = 'Verify with this randomness') => ({
    name: 'verify with it',
    act: async () => {
      click(button(label));
      await until('a verdict', () => quiet() && (has('Verified fair') || has("Something doesn't add up")));
    },
  });

  // ─── A blank file: the paste ───

  add('a blank file: a paste that is not JSON, one that is not a contract, then a draw that verifies', { path: '/verify.html' }, () => [
    settle('the paste', () => has('Load contract')),
    {
      name: 'load text that is not JSON',
      act: () => {
        type('not a contract');
        click(button('Load contract'));
      },
    },
    {
      name: 'load JSON that is not a contract',
      act: () => {
        type('{"v":1}');
        click(button('Load contract'));
      },
    },
    {
      name: 'load the draw',
      act: async () => {
        type(JSON.stringify(DRAW));
        click(button('Load contract'));
        await until('a verdict', settled);
      },
    },
  ]);

  // ─── A downloaded file: the draw baked in ───

  add('a downloaded draw verifies: the proof, then an example draw', { path: '/fair-draw-Draw1.html', file: fill(DRAW) }, () => [
    settle(),
    {
      name: 'show an example draw',
      act: async () => {
        click(button('Show an example draw'));
        await until('the example', () => has('Example coordinates'));
      },
    },
  ]);

  for (const [algo, draw] of Object.entries(ALGO_DRAWS)) add(`a downloaded draw, ${algo}`, { path: '/verify.html', file: fill(draw) }, () => [settle()]);

  add('a downloaded draw that fails, then try again', { path: '/verify.html', file: fill(ALGO_DRAWS['tpg-gen.v9']) }, () => [
    settle(),
    { name: 'try again', act: () => click(button('Try again')) },
    {
      name: 'verify again',
      act: async () => {
        click(button('Verify the draw'));
        await until('a verdict', settled);
      },
    },
  ]);

  add('three rounds and a line; one relay disagrees', { path: '/verify.html', file: fill(LINES), relays: 'one disagrees' }, () => [settle()]);

  // ─── The boundaries dataset, baked in ───
  // The first one reads the file's dataset (and fetches none: its log shows it); targets keeps what it
  // read for the module's life, so the next ones draw on it and read none. A
  // file without its dataset, an older file's, and a served file's fetch are the browser check's and
  // boundaries.test.ts's, where every load is fresh.

  for (const [name, draw] of Object.entries(BORDER_DRAWS))
    add(`a downloaded draw with its dataset baked in: ${name}`, { path: '/verify.html', file: fill(draw, NATURAL_EARTH()) }, () => [settle()]);

  // ─── A link: the code, or the contract itself ───

  add('a stored draw by its code', { path: '/verify.html?c=Draw1', draws: { Draw1: DRAW } }, (release) => [load(release)]);
  add('a code nobody stored', { path: '/verify.html?c=NopeCode' }, (release) => [load(release, 'the error', () => has('No draw found'))]);
  add("the stored draw can't be read", { path: '/verify.html?c=Draw1', readFails: true, draws: { Draw1: DRAW } }, (release) => [
    load(release, 'the error', () => has("Couldn't load the draw")),
  ]);
  add('the baked-in draw wins over the link', { path: '/verify.html?c=Other1', file: fill(DRAW), draws: { Other1: LINES } }, (release) => [load(release)]);
  add('the contract in the link', { path: `/verify.html#contract=${base64(LINES)}` }, () => [settle()]);

  // ─── No drand: the randomness by hand ───

  add('drand unreachable: the randomness by hand', { path: '/verify.html', file: fill(DRAW), relays: 'down' }, () => [
    settle(),
    { name: 'paste something else', act: () => typeInto($('textarea'), 'no round here') },
    { name: 'paste the round', act: () => typeInto($('textarea'), roundPage(contractRounds(DRAW)[0])) },
    verifyWith(),
  ]);

  add("drand unreachable: another round's page pasted", { path: '/verify.html', file: fill(DRAW), relays: 'down' }, () => [
    settle(),
    { name: 'paste the wrong round', act: () => typeInto($('textarea'), roundPage(contractRounds(DRAW)[0] + 1)) },
  ]);

  add('opened offline: airgap mode, every round by hand, then back online', { path: '/verify.html', file: fill(LINES), online: false }, () => [
    settle('the manual entry'),
    {
      name: 'paste two of the three rounds',
      act: () => typeInto($('textarea'), contractRounds(LINES).slice(0, 2).map(roundPage).join('\n')),
    },
    {
      name: 'paste all three',
      act: () => typeInto($('textarea'), contractRounds(LINES).map(roundPage).join('\n')),
    },
    verifyWith(),
    {
      name: 'back online',
      act: () => {
        Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => true });
        window.dispatchEvent(new Event('online'));
      },
    },
  ]);

  add(
    'opened offline with its dataset: a land draw, by hand',
    { path: '/verify.html', file: fill(BORDER_DRAWS['land v4'], NATURAL_EARTH()), online: false },
    () => [
      settle('the manual entry'),
      { name: 'paste the round', act: () => typeInto($('textarea'), contractRounds(BORDER_DRAWS['land v4']).map(roundPage).join('\n')) },
      verifyWith(),
    ],
  );

  add('drand unreachable: back to automatic, then by hand again', { path: '/verify.html', file: fill(DRAW), relays: 'down' }, () => [
    settle(),
    { name: 'paste the round', act: () => typeInto($('textarea'), roundPage(contractRounds(DRAW)[0])) },
    {
      name: 'back to automatic',
      act: async () => {
        click(button('← back to automatic'));
        await until('the button', () => has('Verify the draw'));
      },
    },
    {
      name: 'enter it by hand',
      act: () => click(button('No connection? Enter the randomness yourself')),
    },
  ]);

  // ─── Before the draw ───

  add('before the draw: the countdown, then an example draw', { path: '/verify.html', file: fill(CIRCLES) }, () => [
    settle('the countdown', () => has('fires in')),
    {
      name: 'show an example draw',
      act: async () => {
        click(button('Show an example draw'));
        await until('the example', () => has('Example coordinates'));
      },
    },
  ]);

  return out;
}
