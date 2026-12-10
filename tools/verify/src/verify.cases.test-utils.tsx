// The equivalence cases for the Fair Draw verify page: verify.equivalence.test.tsx plays them on the
// page, so a case uses only the URL, DOM events and the Kit.
//
// Every proof is synthetic: contracts built here with @tpg-kit/fairdraw's buildContract, drawn at a
// time whose drand rounds this file's fake relays answer
// with made-up signatures (a quicknet round is its signature alone: randomness = SHA-256(signature),
// and nothing checks the BLS signature). One draw verifies; one was edited after its fingerprint was
// shared; one of each generation algorithm id, v1 to v5 (packages/fairdraw README), plus one no
// verifier knows; the equivalence test checks the v5 draw's targets are the ones @tpg-kit/fairdraw draws.
//
// The world a case sets up:
// - the stored draws (the Worker's GET /fairdraw/:code), which the Kit's Provide hands the page's
//   backend: siteApi().fairdraw.get (the test's mock). A draw loads when a step lets it (`release`),
//   so the first frame never races the load;
// - globalThis.fetch: the four drand relays (up, down, or one disagreeing), /verify.html (the offline
//   verifier's file, or a 404) and the boundaries dataset under /data/ (the test site serves its data
//   folder there). Every request is logged;
// - the clipboard (logged), navigator.onLine, a deterministic crypto.getRandomValues for the example
//   draw, and the download (URL.createObjectURL and the anchor's click, logged with the file).
// Each case puts back what it replaced when it unmounts. Date is frozen at CLOCK by the test file; the
// page's one-second clock keeps ticking but reads the frozen time.
import { createRouter, memoryHistory } from '@solidjs/router';
import { buildContract, bytesToHex, contractHash, contractRounds, DEFAULT_RELAYS, type FairDrawContract, QUICKNET, sha256, utf8 } from '@tpg-kit/fairdraw';
import type { GenerationSettings } from '@tpg-kit/targets';
import type { JSX } from '@solidjs/web';
import { flush, onCleanup } from 'solid-js';
import { $, $$, type Case, click, type Log, type Run, typeInto } from '../../../tooling/vitest/equiv.test-utils';

/** The stored draws, as the side's backend reads them. */
export interface World {
  getContract(code: string): Promise<FairDrawContract | null>;
}

/** The page the cases play on. */
export interface Kit {
  // biome-ignore lint/suspicious/noExplicitAny: the page is taken as it is.
  Verify: (props: any) => JSX.Element;
  /** Puts the world where the side's backend reads it. */
  Provide: (props: { world: World; children: JSX.Element }) => JSX.Element;
}

/** The mock's epoch (2030-03-14T12:00:00Z): Date is frozen here while the cases run. */
export const CLOCK = Date.UTC(2030, 2, 14, 12, 0, 0);

/** Long ago (a drand round the fake relays answer), and an hour after CLOCK (the draw is still to come). */
const PAST = '2026-06-01T10:00:00Z';
const FUTURE = '2030-03-14T13:00:00Z';

const gen = (g: Partial<GenerationSettings>): GenerationSettings => ({
  area: 'world',
  countryCodes: [],
  customGeoJson: '',
  customGeoJsonName: '',
  targetMode: 'point',
  targetCount: 2,
  minSeparationKm: 0,
  ...g,
});

/** A contract as the host builds it, pinned to `algo` (buildContract pins the newest, v5). */
const contract = (algo: string, input: Parameters<typeof buildContract>[0]): FairDrawContract => ({ ...buildContract(input), algo });

/** The published draw every case that verifies uses: two points anywhere, drawn by v4. */
export const DRAW = contract('tpg-gen.v4', { drawTimeUtc: PAST, seed: 'synthetic round 1', generation: gen({}) });
/** DRAW with its note edited after its fingerprint was shared. */
const EDITED: FairDrawContract = { ...DRAW, seed: 'synthetic round 1 (edited)' };
/** One draw under each generation algorithm id: v1 to v5, and one no verifier knows. */
export const ALGO_DRAWS: Record<string, FairDrawContract> = Object.fromEntries(
  ['tpg-gen.v1', 'tpg-gen.v2', 'tpg-gen.v3', 'tpg-gen.v4', 'tpg-gen.v5', 'tpg-gen.v9'].map((algo) => [
    algo,
    contract(algo, { drawTimeUtc: PAST, seed: 'synthetic algorithms', generation: gen({ minSeparationKm: 500 }) }),
  ]),
);
/** Three rounds mixed, one line. */
const LINES = contract('tpg-gen.v4', {
  drawTimeUtc: PAST,
  seed: 'synthetic lines',
  roundCount: 3,
  generation: gen({ targetMode: 'line', targetCount: 1, minLineLengthKm: 800, maxLineLengthKm: 2000 }),
});
/** Still to come: three circles, three rounds. */
const CIRCLES = contract('tpg-gen.v4', {
  drawTimeUtc: FUTURE,
  seed: 'synthetic circles',
  roundCount: 3,
  generation: gen({ targetMode: 'circle', targetCount: 3, circleRadiusKm: 400 }),
});
/** Still to come: a draw inside a country's borders (its offline file carries the boundaries). */
const BORDERS = contract('tpg-gen.v4', { drawTimeUtc: FUTURE, seed: 'synthetic borders', generation: gen({ area: 'countries', countryCodes: ['FR'] }) });

/** A made-up quicknet signature for a round (48 bytes): the fake relays' answer. */
export function signature(round: number): string {
  return bytesToHex(sha256(utf8(`synthetic drand round ${round}`))) + bytesToHex(sha256(utf8(`synthetic drand round ${round}, second half`))).slice(0, 32);
}

/** What a relay's /v2/chains/<chain>/rounds/<n> page shows: what a person pastes by hand. */
const roundPage = (round: number) => JSON.stringify({ round, signature: signature(round) });

/** The offline verifier's file: its two placeholders, or (an older file) the contract's only. */
const VERIFIER =
  '<html><body><script id="fairdraw-contract" type="application/json">null</script><script id="fairdraw-dataset" type="application/json">null</script><div id="root"></div></body></html>';
const OLDER_VERIFIER = '<html><body><script id="fairdraw-contract" type="application/json">null</script><div id="root"></div></body></html>';
/** A stand-in for the boundaries dataset (the offline file only carries its text). */
const BOUNDARIES =
  '{"type":"FeatureCollection","features":[{"type":"Feature","properties":{"name":"Synthetica","iso_a2":"FR"},"geometry":{"type":"Polygon","coordinates":[[[1,45],[3,45],[3,47],[1,47],[1,45]]]}}]}';

interface Setup {
  /** Where the page opens. */
  path: string;
  draws?: Record<string, FairDrawContract>;
  /** The Worker can't be read. */
  readFails?: boolean;
  relays?: 'up' | 'down' | 'one disagrees';
  /** /verify.html's text, or null for a 404. */
  verifier?: string | null;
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

/** The case's world: the draws, fetch, the clipboard, the network state, randomness and downloads. Returns what puts them back. */
function install(setup: Setup, log: Log, gate: Promise<void>): { world: World; restore: () => void } {
  const restores: (() => void)[] = [];
  const replace = <T extends object>(target: T, key: PropertyKey, value: unknown) => {
    const own = Object.getOwnPropertyDescriptor(target, key);
    Object.defineProperty(target, key, { configurable: true, writable: true, value });
    restores.push(() => (own ? Object.defineProperty(target, key, own) : delete (target as Record<PropertyKey, unknown>)[key]));
  };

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
    if (url === '/verify.html') return setup.verifier == null ? respond(404, 'Not found') : respond(200, setup.verifier);
    if (url.startsWith('/data/countries-10m.geojson?v=')) return respond(200, BOUNDARIES);
    throw new TypeError('Failed to fetch');
  });

  replace(navigator, 'clipboard', { writeText: async (text: string) => log(`clipboard ${text}`) });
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

  // The download: the file's name and its text.
  let pending: Blob | null = null;
  replace(URL, 'createObjectURL', (blob: Blob) => {
    pending = blob;
    return 'blob:verify-download';
  });
  replace(URL, 'revokeObjectURL', (url: string) => log(`revokeObjectURL ${url}`));
  replace(HTMLAnchorElement.prototype, 'click', function (this: HTMLAnchorElement) {
    const blob = pending;
    log(`download ${this.download} from ${this.getAttribute('href')} (${blob?.type})`);
    if (!blob) return;
    // jsdom's Blob has no text(): read it as a page's FileReader would.
    const reader = new FileReader();
    reader.onload = () => log(`downloaded ${String(reader.result)}`);
    reader.readAsText(blob);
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
/** Nothing running: no spinner (a verification), no download being prepared. */
const quiet = () => !$('.animate-spin') && !has('Preparing…');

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
  for (let i = 0; i < 2000 && !done(); i++) await tick();
  if (!done()) throw new Error(`the page never got to: ${what}`);
  for (let i = 0; i < 5; i++) await tick();
}

/** The page has settled on a verdict (or on asking for the randomness by hand). */
const settled = () =>
  quiet() && (has('Verified fair') || has("Something doesn't add up") || has('Step 2 — paste what you see') || has('Verify the draw') || has('fires in'));

const button = (label: string) => {
  const b = $$('button').find((e) => e.textContent?.trim() === label);
  if (!b) throw new Error(`no button "${label}"`);
  return b;
};
const buttonStarting = (label: string) => {
  const b = $$('button').find((e) => e.textContent?.trim().startsWith(label));
  if (!b) throw new Error(`no button starting "${label}"`);
  return b;
};

/**
 * Digit runs of 17 or more (a hex hash, a coordinate's digits) written in groups of six, in every frame
 * and log line: the privacy sweep flags such runs in a golden (D77).
 */
export function grouped(run: Run): Run {
  const g = (s: string) => s.replace(/\d{17,}/g, (m) => m.match(/\d{1,6}/g)!.join(' '));
  return { frames: run.frames.map((f) => ({ ...f, dom: g(f.dom) })), log: run.log.map(g), storage: run.storage };
}

export function cases(k: Kit): Case[] {
  const out: Case[] = [];

  /** A case: the page at `setup.path` in a router, over the world; `release` lets a stored draw load. */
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
        const Router = createRouter({ routes: [{ path: '*all', component: () => null }], history: memoryHistory(setup.path) });
        return (
          <Router>
            {() => (
              <k.Provide world={world}>
                <k.Verify />
              </k.Provide>
            )}
          </Router>
        );
      },
      steps: steps(() => release()),
    });
  };
  const load = (release: () => void, what = 'a verdict', done = settled) => ({
    name: 'the draw loads',
    act: async () => {
      release();
      await until(what, done);
    },
  });

  // ─── No draw in the link: the intro and the paste ───

  add('no draw: the intro, a paste that is not JSON, one that is not a contract, then a draw that verifies', { path: '/verify' }, () => [
    { name: 'open the paste', act: () => click(button('Paste a draw contract')) },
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

  add('a code nobody stored', { path: '/verify?c=NopeCode' }, (release) => [
    load(release, 'the error', () => has('No draw found')),
    { name: 'open the paste', act: () => click(button('Paste a draw contract')) },
  ]);

  add("the stored draw can't be read", { path: '/verify?c=Draw1', readFails: true, draws: { Draw1: DRAW } }, (release) => [
    load(release, 'the error', () => has("Couldn't load the draw")),
  ]);

  // ─── A published draw verifies ───

  add(
    'a draw that verifies, with its fingerprint: the proof, then copy it',
    { path: `/verify?c=Draw1&h=${contractHash(DRAW).hex}`, draws: { Draw1: DRAW } },
    (release) => [
      load(release),
      { name: 'copy the coordinates', act: () => click(button('Copy all')) },
      { name: 'copy the contract', act: () => click(button('Copy JSON')) },
      {
        name: 'show an example draw',
        act: async () => {
          click(button('Show an example draw'));
          await until('the example', () => has('Example coordinates'));
        },
      },
    ],
  );

  add(
    'tampered: the stored draw is not the fingerprinted one; try again',
    { path: `/verify?c=Draw1&h=${contractHash(DRAW).hex}`, draws: { Draw1: EDITED } },
    (release) => [
      load(release),
      { name: 'try again', act: () => click(button('Try again')) },
      {
        name: 'verify again',
        act: async () => {
          click(button('Verify the draw'));
          await until('a verdict', settled);
        },
      },
    ],
  );

  for (const [algo, draw] of Object.entries(ALGO_DRAWS)) {
    const code = `Draw${algo.slice(-2)}`;
    add(`contract ${algo}`, { path: `/verify?c=${code}`, draws: { [code]: draw } }, (release) => [load(release)]);
  }

  add('three rounds and a line; one relay disagrees', { path: '/verify?c=Lines1', draws: { Lines1: LINES }, relays: 'one disagrees' }, (release) => [
    load(release),
  ]);

  // ─── No drand: the randomness by hand ───

  add('drand unreachable: the randomness by hand', { path: '/verify?c=Draw1', draws: { Draw1: DRAW }, relays: 'down' }, (release) => [
    // The failed fetch is a failed step: the verdict, then "Try again" opens the manual entry.
    load(release),
    { name: 'try again', act: () => click(button('Try again')) },
    { name: 'paste something else', act: () => typeInto($('textarea'), 'no round here') },
    { name: 'paste the wrong round', act: () => typeInto($('textarea'), roundPage(contractRounds(DRAW)[0] + 1)) },
    { name: 'paste the round', act: () => typeInto($('textarea'), roundPage(contractRounds(DRAW)[0])) },
    {
      name: 'verify with it',
      act: async () => {
        click(button('Verify with this randomness'));
        await until('a verdict', settled);
      },
    },
  ]);

  add('drand unreachable: back to automatic, then by hand again', { path: '/verify?c=Draw1', draws: { Draw1: DRAW }, relays: 'down' }, (release) => [
    // The page has run this draw by itself once: back to automatic, it offers the button, and doesn't run it again.
    load(release),
    { name: 'try again', act: () => click(button('Try again')) },
    { name: 'paste the round', act: () => typeInto($('textarea'), roundPage(contractRounds(DRAW)[0])) },
    {
      name: 'back to automatic',
      act: async () => {
        click(button('← back to automatic'));
        await until('the button', () => quiet() && has('Verify the draw'));
      },
    },
    { name: 'enter it by hand', act: () => click(button('No connection? Enter the randomness yourself')) },
  ]);

  add('offline from the start, then back online', { path: '/verify?c=Lines1', draws: { Lines1: LINES }, online: false }, (release) => [
    load(release, 'the manual entry'),
    {
      name: 'paste two of the three rounds',
      act: () => typeInto($('textarea'), contractRounds(LINES).slice(0, 2).map(roundPage).join('\n')),
    },
    {
      name: 'back online',
      act: () => {
        Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => true });
        window.dispatchEvent(new Event('online'));
      },
    },
    {
      name: 'back to automatic',
      act: async () => {
        click(button('← back to automatic'));
        await until('a verdict', () => quiet() && (has('Verified fair') || has("Something doesn't add up")));
      },
    },
  ]);

  // ─── Before the draw ───

  add('before the draw: the countdown, then an example draw', { path: '/verify?c=Circles1', draws: { Circles1: CIRCLES } }, (release) => [
    load(release, 'the countdown'),
    {
      name: 'show an example draw',
      act: async () => {
        click(button('Show an example draw'));
        await until('the example', () => has('Example coordinates'));
      },
    },
    { name: 'copy the example', act: () => click(button('Copy all')) },
  ]);

  // ─── The offline verifier ───

  const download = {
    name: 'download the offline verifier',
    act: async () => {
      click(buttonStarting('Offline verifier'));
      await until('the file or its error', () => quiet() && ($$('div').some((d) => d.textContent?.startsWith("Couldn't prepare")) || has('Offline verifier')));
      for (let i = 0; i < 20; i++) await tick();
    },
  };
  add('offline verifier: no draw loaded', { path: '/verify', verifier: VERIFIER }, () => [download]);
  add('offline verifier: a world draw', { path: '/verify?c=Circles1', draws: { Circles1: CIRCLES }, verifier: VERIFIER }, (release) => [
    load(release, 'the countdown'),
    download,
  ]);
  add(
    'offline verifier: a draw inside borders, in an older file',
    { path: '/verify?c=Borders1', draws: { Borders1: BORDERS }, verifier: OLDER_VERIFIER },
    (release) => [load(release, 'the countdown'), download],
  );
  add("offline verifier: the file isn't there", { path: '/verify', verifier: null }, () => [download]);

  return out;
}
