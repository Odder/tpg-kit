// A draw by its link, then another by link. The page follows its link's `?c=` (it read the code once,
// at mount, before Solid 2), so a new code is another draw on the same page. Everything the page
// worked out for the old draw (its run and checklist, its verdict, its targets and the map's, the
// example) stays with the old draw: the new one starts from nothing and runs by itself, once, and a
// run for the old draw that ends late lands nowhere. Kept for the page instead, the new draw's
// fingerprint and note showed over the old draw's coordinates under "Verified fair".
//
// A paste is a question too, and a newer one than a link's draw still on its way: what the link's
// read answers after a paste (a draw, none, or a failure) doesn't land.
//
// The page is mounted as the shell mounts it, under a router and an <Errored>, with links to follow
// inside the router. Date is frozen at CLOCK, and the fake relays answer every round with a made-up
// signature (verify.cases.test-utils). A test can hold a draw's read, or a round's relays, until it
// lets them answer.
import { createRouter, memoryHistory } from '@solidjs/router';
import { render } from '@solidjs/web';
import { bytesToHex, contractHash, contractRounds, DEFAULT_RELAYS, type FairDrawContract, hexToBytes, runContract, sha256 } from '@tpg-kit/fairdraw';
import { Errored, flush } from 'solid-js';
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest';
import { Verify } from './Verify';
import { CLOCK, DRAW, signature } from './verify.cases.test-utils';

/** The stored draws by their codes, each read held back while a test says so. */
const world = vi.hoisted(() => {
  const held = new Map<string, { wait: Promise<void>; go: () => void }>();
  const draws: Record<string, unknown> = {};
  return {
    draws,
    /** The reads of `code` wait until `release(code)`. */
    hold(code: string) {
      let go = () => {};
      const wait = new Promise<void>((r) => {
        go = r;
      });
      held.set(code, { wait, go });
    },
    release(code: string) {
      held.get(code)?.go();
      held.delete(code);
    },
    async get(code: string) {
      await held.get(code)?.wait;
      const c = draws[code];
      if (c === 'unreadable') throw new Error('503: the Worker is down');
      return c ? structuredClone(c) : null;
    },
    reset() {
      for (const h of held.values()) h.go();
      held.clear();
      for (const k of Object.keys(draws)) delete draws[k];
    },
  };
});

vi.mock('@tpg-kit/shell/api', () => ({
  siteApi: () => ({ fairdraw: { get: (code: string) => world.get(code) } }),
  siteFetch: () => (url: string) => globalThis.fetch(url),
}));
vi.mock('@tpg-kit/shell', () => ({ installedSite: () => ({ platform: { dataUrl: '/data/' } }), boundariesUrlFor: () => '/data/countries-10m.geojson' }));
vi.mock('@tpg-kit/map', async (importOriginal) => ({ ...(await importOriginal<object>()), ...(await import('./map-probe.test-utils')) }));

/**
 * The draw every test opens first, the same draw with another note, a draw an hour later (its round is
 * its own), and one to paste.
 */
const A = DRAW;
const B: FairDrawContract = { ...DRAW, seed: 'synthetic round B' };
const C: FairDrawContract = { ...DRAW, target: { ...DRAW.target, drawTimeUtc: '2026-06-01T11:00:00.000Z' }, seed: 'synthetic round C' };
const P: FairDrawContract = { ...DRAW, seed: 'synthetic pasted round' };
const DRAWS = { A, B, C, P };

/** drand's relays: every request is logged by its round, and a held round waits until released (or fails then). */
const relays = {
  asked: [] as number[],
  held: new Map<number, { wait: Promise<void>; go: () => void; fail: boolean }>(),
  hold(rounds: number[]) {
    for (const round of rounds) {
      let go = () => {};
      const wait = new Promise<void>((r) => {
        go = r;
      });
      relays.held.set(round, { wait, go, fail: false });
    }
  },
  release(rounds: number[], how: 'answer' | 'fail' = 'answer') {
    for (const round of rounds) {
      const h = relays.held.get(round);
      if (!h) continue;
      h.fail = how === 'fail';
      relays.held.delete(round);
      h.go();
    }
  },
};
const RELAY = /\/v2\/chains\/[0-9a-f]+\/rounds\/(\d+)$/;

beforeAll(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(CLOCK);
  vi.stubGlobal('fetch', async (input: unknown) => {
    const m = String(input).match(RELAY);
    if (!m) throw new TypeError('Failed to fetch');
    const round = Number(m[1]);
    relays.asked.push(round);
    const h = relays.held.get(round);
    if (h) {
      await h.wait;
      if (h.fail) throw new TypeError('Failed to fetch');
    }
    const body = JSON.stringify({ round, signature: signature(round) });
    return { ok: true, status: 200, json: async () => JSON.parse(body), text: async () => body };
  });
});
afterAll(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

let dispose = () => {};
afterEach(() => {
  dispose();
  dispose = () => {};
  document.body.replaceChildren();
  world.reset();
  relays.release([...relays.held.keys()]);
  relays.asked.length = 0;
});

/** The page at `path`, under a boundary standing in for the shell's, with a link to each draw. */
const open = (path: string) => {
  const Router = createRouter({ routes: [{ path: '*all', component: () => null }], history: memoryHistory(path) });
  const root = document.createElement('div');
  document.body.append(root);
  dispose = render(
    () => (
      <Router>
        {() => (
          <Errored fallback={(error) => <p data-shell-notice>{String((error() as Error)?.message ?? error())}</p>}>
            <nav>
              <a href="/verify?c=A">to A</a>
              <a href="/verify?c=B">to B</a>
              <a href="/verify?c=C">to C</a>
            </nav>
            <Verify />
          </Errored>
        )}
      </Router>
    ),
    root,
  );
  flush();
};
/** A click on an in-router link: the router takes it, and the page stays. */
const follow = (href: string) => {
  (document.querySelector(`a[href="${href}"]`) as HTMLAnchorElement).click();
  flush();
};
const button = (label: string) => [...document.querySelectorAll('button')].find((b) => b.textContent?.trim() === label) as HTMLButtonElement;
/** Opens the paste box, types the text in and loads it: three events, a flush after each. */
const paste = (text: string) => {
  button('Paste a draw contract').click();
  flush();
  const box = document.querySelector('textarea') as HTMLTextAreaElement;
  box.value = text;
  box.dispatchEvent(new Event('input', { bubbles: true }));
  flush();
  button('Load contract').click();
  flush();
};
/** The page's line above the draw (what it couldn't do), if any. */
const line = () => document.querySelector('.text-xs.text-accent-red')?.textContent ?? null;

const tick = () => new Promise<void>((r) => setTimeout(r, 0));
const text = () => document.body.textContent ?? '';
/** Waits, macrotask by macrotask, until `done` or for long enough (what follows says what the page shows), then a few more. */
const until = async (done: () => boolean, turns = 400) => {
  for (let i = 0; i < turns && !done(); i++) await tick();
  for (let i = 0; i < 5; i++) await tick();
};
/** Lets what is on its way land. */
const some = () => until(() => false, 40);
const verified = () => text().includes('Verified fair') && !document.querySelector('.animate-spin');
const verifying = () => text().includes('Verifying the draw');

/** The page's checklist, a row a line. */
const checklist = () =>
  [...([...document.querySelectorAll('ul')].find((ul) => ul.previousElementSibling?.textContent === 'Verification steps')?.children ?? [])].map(
    (li) => li.textContent,
  );

/** What the page shows: whose fingerprint and note, its verdict, the drawn rows and the map's markers. */
const shows = () => {
  const t = text();
  const markers = document.querySelector('[data-probe="BatchedMarkerLayer"]') as HTMLElement | null;
  const points = (JSON.parse(markers?.dataset.props ?? '{"markers":[]}').markers as { point: { lat: number; lng: number } }[]).map(
    (m) => `${m.point.lat.toFixed(5)}, ${m.point.lng.toFixed(5)}`,
  );
  return {
    fingerprint: Object.entries(DRAWS)
      .filter(([, c]) => t.includes(contractHash(c).hex))
      .map(([name]) => name),
    note: Object.entries(DRAWS)
      .filter(([, c]) => t.includes(`Draw note: ${c.seed}`))
      .map(([name]) => name),
    verified: t.includes('Verified fair'),
    rows: [...document.querySelectorAll('span.font-mono')].map((e) => e.textContent?.trim() ?? '').filter((s) => /^\d+\. /.test(s)),
    markers: points,
    notice: document.querySelector('[data-shell-notice]')?.textContent ?? null,
  };
};

/** What the page shows for a draw it has verified: its own fingerprint, note, rows and markers. */
async function verifiedAs(name: keyof typeof DRAWS) {
  const c = DRAWS[name];
  const randomness = contractRounds(c).map((r) => bytesToHex(sha256(hexToBytes(signature(r)))));
  const targets = await runContract(c, randomness);
  return {
    fingerprint: [name],
    note: [name],
    verified: true,
    rows: targets.map((t, i) => `${i + 1}. ${t.coord.lat.toFixed(5)}, ${t.coord.lng.toFixed(5)}`),
    markers: targets.map((t) => `${t.coord.lat.toFixed(5)}, ${t.coord.lng.toFixed(5)}`),
    notice: null,
  };
}
/** The page with no draw: the intro, nothing verified, nothing drawn. */
const NOTHING = { fingerprint: [], note: [], verified: false, rows: [], markers: [], notice: null };

/** The runs the page has started: each asks every relay for each of its draw's rounds, and every draw here mixes one. */
const runs = () => relays.asked.length / DEFAULT_RELAYS.length;

it('the draws here: one round each, and each draws targets of its own', async () => {
  expect([A, B, C].map((c) => contractRounds(c).length)).toEqual([1, 1, 1]);
  expect(contractRounds(B)).toEqual(contractRounds(A));
  expect(contractRounds(C)).not.toEqual(contractRounds(A));
  const rows = await Promise.all((['A', 'B', 'C'] as const).map(async (n) => (await verifiedAs(n)).rows.join()));
  expect(new Set(rows).size).toBe(3);
});

it('a draw verified, then another by link: the page starts from nothing, the new draw runs by itself and shows its own; back to the first, its own again', async () => {
  Object.assign(world.draws, DRAWS);
  open('/verify?c=A');
  await until(verified);
  expect(shows()).toEqual(await verifiedAs('A'));
  expect(runs()).toBe(1);

  // B's draw is on its way: nothing worked out for A is left meanwhile.
  world.hold('B');
  follow('/verify?c=B');
  await some();
  expect(shows()).toEqual(NOTHING);
  expect(checklist()).toEqual([]);
  world.release('B');
  await until(verified);
  expect(shows()).toEqual(await verifiedAs('B'));
  expect(runs()).toBe(2);

  follow('/verify?c=A');
  await until(verified);
  expect(shows()).toEqual(await verifiedAs('A'));
  expect(runs()).toBe(3);
});

it('another draw by link while the first run waits for drand (the audit’s case): the new draw runs, and shows its own targets', async () => {
  Object.assign(world.draws, DRAWS);
  relays.hold(contractRounds(A));
  open('/verify?c=A');
  await until(verifying);
  expect(runs()).toBe(1);

  // B mixes the same round, so its run waits behind the same relays.
  follow('/verify?c=B');
  await until(() => runs() === 2);
  expect({ ...shows(), verifying: verifying() }).toEqual({ ...NOTHING, fingerprint: ['B'], note: ['B'], verifying: true });
  relays.release(contractRounds(A));
  await until(verified);
  expect(shows()).toEqual(await verifiedAs('B'));
  expect(runs()).toBe(2);
});

it('another draw by link while the first run waits for drand, the first run ending last: it lands nowhere', async () => {
  Object.assign(world.draws, DRAWS);
  relays.hold(contractRounds(A));
  open('/verify?c=A');
  await until(verifying);

  follow('/verify?c=C');
  await until(verified);
  const asC = await verifiedAs('C');
  expect(shows()).toEqual(asC);
  const steps = checklist();
  expect(steps).toHaveLength(5);
  expect(steps.join('\n')).toContain(`round ${contractRounds(C)[0]} agreed by ${DEFAULT_RELAYS.length} relays`);

  // A's run gets its round now, and finishes: nothing of it shows.
  relays.release(contractRounds(A));
  await some();
  expect(shows()).toEqual(asC);
  expect(checklist()).toEqual(steps);
  expect(runs()).toBe(2);
});

it('a run for the old draw that fails late on drand doesn’t send the new draw to the randomness by hand', async () => {
  Object.assign(world.draws, DRAWS);
  relays.hold(contractRounds(A));
  open('/verify?c=A');
  await until(verifying);

  world.hold('C');
  follow('/verify?c=C');
  relays.release(contractRounds(A), 'fail');
  await some();
  world.release('C');
  await until(verified);
  expect(shows()).toEqual(await verifiedAs('C'));
  expect(text()).not.toContain('Step 2 — paste what you see');
});

it('a paste while the link’s draw is on its way is the newer question: the link’s draw, landing after it, takes nothing from it', async () => {
  Object.assign(world.draws, DRAWS);
  world.hold('A');
  open('/verify?c=A');
  paste(JSON.stringify(P));
  await until(verified);
  const pasted = await verifiedAs('P');
  expect(shows()).toEqual(pasted);
  expect(runs()).toBe(1);

  world.release('A');
  await some();
  expect(shows()).toEqual(pasted);
  expect(line()).toBeNull();
  expect(runs()).toBe(1);
});

it('nor does the link’s answer that it has no such draw, or that it couldn’t read it', async () => {
  for (const [code, draw] of [
    ['Nope', undefined],
    ['Down', 'unreadable'],
  ] as const) {
    Object.assign(world.draws, DRAWS, { [code]: draw });
    world.hold(code);
    open(`/verify?c=${code}`);
    paste(JSON.stringify(P));
    await until(verified);
    world.release(code);
    await some();
    expect([code, shows(), line()]).toEqual([code, await verifiedAs('P'), null]);
    dispose();
    document.body.replaceChildren();
    world.reset();
  }
});

it('a paste the page refuses asks nothing: the link’s draw lands when it comes, and the refusal’s line goes', async () => {
  Object.assign(world.draws, DRAWS);
  world.hold('A');
  open('/verify?c=A');
  paste('{"v":1}');
  expect(line()).toBe('Invalid contract JSON: Not a Fair Draw contract.');
  world.release('A');
  await until(verified);
  expect(shows()).toEqual(await verifiedAs('A'));
  expect(line()).toBeNull();
});
