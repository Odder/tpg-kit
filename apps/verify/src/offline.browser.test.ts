// The browser check (vitest.browser.config.ts; `pnpm --filter verify check:offline`, outside ci:local):
// the built verify.html, opened from disk in Chromium with every request off the disk blocked, does
// what a person relies on it for. Every proof is synthetic (offline.proofs.test-utils.ts), each file a
// verify page's download of it (fill()), its drand rounds pasted by hand.
//
// - Opened offline (airgap), the file makes no request at all: blank, with a draw, with a draw and its
//   dataset, and with a boundaries draw whose dataset it lacks (it refuses that one, saying why).
// - Online with the network blocked, the only thing it asks for is the draw's drand rounds, from the
//   relays, before dropping to the manual entry: drand rounds are entered, not fetched, offline.
// - What it draws is what @tpg-kit/fairdraw draws for the proof, under every algorithm id, and the map
//   shows a dot for every end of every target (SVG the browser lays out, not unknown elements).
// The file is the production build, as a site's is (build.test-utils.ts).
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { type Browser, chromium } from '@playwright/test';
import { bytesToHex, contractRounds, type FairDrawContract, hexToBytes, runContract, sha256 } from '@tpg-kit/fairdraw';
import { setBoundariesLoader } from '@tpg-kit/targets';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildVerifier } from './build.test-utils';
import { ALGO_DRAWS, BORDER_DRAWS, DRAW, fill, LINES, NATURAL_EARTH, PAST, roundPage, signature } from './offline.proofs.test-utils';

let browser: Browser;
let files: string;
let newFile: string;
beforeAll(async () => {
  files = mkdtempSync(join(tmpdir(), 'verify-files-'));
  const out = join(files, 'new');
  await buildVerifier({ build: { outDir: out, emptyOutDir: true } });
  newFile = readFileSync(join(out, 'verify.html'), 'utf8');
  browser = await chromium.launch();
  setBoundariesLoader(async () => JSON.parse(NATURAL_EARTH()));
});
afterAll(async () => {
  await browser?.close();
  setBoundariesLoader(null);
  if (files) rmSync(files, { recursive: true, force: true });
});

/** A built file as a verify page hands it out for `draw` (with the dataset when given), on disk. */
function download(built: string, name: string, draw?: FairDrawContract, dataset?: string): string {
  // A built file holds verify.html's placeholders byte for byte (build.test.ts), which the page fills.
  const html = draw ? fill(draw, dataset, built) : built;
  const path = join(files, `${name}.html`);
  writeFileSync(path, html);
  return path;
}

interface Opened {
  /** The verdict and what the file shows: the coordinates in its list, its error lines. */
  verdict: 'verified' | 'refused' | 'manual' | 'paste' | 'neither';
  coordinates: string[];
  /** The map's dots: SVG circles the browser gave a size. */
  dots: number;
  text: string;
  /** Every request off the disk the page made (each one blocked). */
  requests: string[];
  errors: string[];
}

/**
 * Opens a file from disk, offline or with the network blocked, and (when it asks) pastes the draw's
 * rounds by hand and verifies; returns what it showed and every request it made off the disk.
 */
async function open(path: string, { offline, paste }: { offline: boolean; paste?: FairDrawContract }): Promise<Opened> {
  const context = await browser.newContext({ offline, locale: 'en-US', timezoneId: 'UTC' });
  const requests: string[] = [];
  const errors: string[] = [];
  context.on('request', (r) => {
    if (!r.url().startsWith('file:')) requests.push(r.url());
  });
  await context.route('**/*', (route) => (route.request().url().startsWith('file:') ? route.continue() : route.abort()));
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  try {
    await page.goto(pathToFileURL(path).href);
    const body = page.locator('body');
    // What the page shows: rendered text, so a closed <details> (the proof) and the CSS's case read as a person sees them.
    // biome-ignore lint/performance/useDomNodeTextContent: Playwright's locator, not a DOM node: the rendered text is the point
    const shown = async () => (await body.innerText()).replace(/\s+/g, ' ');
    const state = async () => {
      const t = await shown();
      if (t.includes('Verified fair')) return 'verified';
      if (t.includes("Something doesn't add up")) return 'refused';
      if (t.includes('Step 2 — paste what you see')) return 'manual';
      if (t.includes('Load contract')) return 'paste';
      return 'neither';
    };
    await expect.poll(state, { timeout: 30_000 }).not.toBe('neither');
    if ((await state()) === 'manual' && paste) {
      await page.locator('textarea').fill(contractRounds(paste).map(roundPage).join('\n'));
      await page.getByRole('button', { name: 'Verify with this randomness' }).click();
      await expect.poll(state, { timeout: 60_000 }).toMatch(/verified|refused/);
    }
    const text = await shown();
    return {
      verdict: await state(),
      coordinates: [...text.matchAll(/\b\d+\. -?\d+\.\d{5}, -?\d+\.\d{5}(?: → -?\d+\.\d{5}, -?\d+\.\d{5})?(?: · r \d+ km)?/g)].map((m) => m[0]),
      dots: await page.evaluate(
        () => [...document.querySelectorAll('svg circle')].filter((c) => c instanceof SVGCircleElement && c.getBoundingClientRect().width > 0).length,
      ),
      text,
      requests,
      errors,
    };
  } finally {
    await context.close();
  }
}

/** The coordinates @tpg-kit/fairdraw draws for a proof, from the fake relays' randomness, as the file lists them. */
async function drawn(draw: FairDrawContract): Promise<string[]> {
  const randomness = contractRounds(draw).map((r) => bytesToHex(sha256(hexToBytes(signature(r)))));
  const targets = await runContract(draw, randomness);
  return targets.map(
    (t, i) =>
      `${i + 1}. ${t.coord.lat.toFixed(5)}, ${t.coord.lng.toFixed(5)}` +
      (t.lineEnd ? ` → ${t.lineEnd.lat.toFixed(5)}, ${t.lineEnd.lng.toFixed(5)}` : '') +
      (t.radius != null ? ` · r ${Math.round(t.radius)} km` : ''),
  );
}

/** The proofs both files are given: every algorithm id, three rounds and a line, and the boundaries draws with their dataset. */
const PROOFS: [name: string, draw: FairDrawContract, dataset: boolean][] = [
  ...Object.entries(ALGO_DRAWS).map(([algo, d]): [string, FairDrawContract, boolean] => [algo, d, false]),
  ['three rounds, a line', LINES, false],
  ...Object.entries(BORDER_DRAWS).map(([name, d]): [string, FairDrawContract, boolean] => [name, d, true]),
];
const knows = (draw: FairDrawContract, file: 'old' | 'new') => /^tpg-gen\.v[1-4]$/.test(draw.algo) || (file === 'new' && draw.algo === 'tpg-gen.v5');

describe('the new file, opened from disk', () => {
  it('blank: the paste, and no request, offline or online', async () => {
    const path = download(newFile, 'blank');
    for (const offline of [true, false]) {
      const r = await open(path, { offline });
      expect(r.verdict).toBe('paste');
      expect(r.requests).toEqual([]);
      expect(r.errors).toEqual([]);
    }
  });

  for (const [name, draw, dataset] of PROOFS)
    it(`offline, ${name}${dataset ? ' (its dataset baked in)' : ''}: airgap mode, the rounds by hand, the verdict, no request`, async () => {
      const r = await open(download(newFile, `new-${name}`, draw, dataset ? NATURAL_EARTH() : undefined), { offline: true, paste: draw });
      expect(r.text).toMatch(/airgap mode/i);
      expect(r.requests).toEqual([]);
      expect(r.errors).toEqual([]);
      if (knows(draw, 'new')) {
        expect(r.verdict).toBe('verified');
        expect(r.coordinates).toEqual(await drawn(draw));
        // a dot for a point or a circle's centre, two for a line
        expect(r.dots).toBe(r.coordinates.reduce((n, c) => n + (c.includes(' → ') ? 2 : 1), 0));
      } else {
        expect(r.verdict).toBe('refused');
        expect(r.text).toContain(`This contract pins generation algorithm "${draw.algo}", which this verifier doesn't know`);
      }
    });

  it('offline, a boundaries draw whose file lacks the dataset: refused, saying why, and no request', async () => {
    const r = await open(download(newFile, 'new-no-dataset', BORDER_DRAWS['borders v4']), { offline: true, paste: BORDER_DRAWS['borders v4'] });
    expect(r.verdict).toBe('refused');
    expect(r.text).toContain('This draw samples within country boundaries, which are not baked into this file');
    expect(r.requests).toEqual([]);
  });

  it('offline, the dataset injected before the root (a page filling an older file): read all the same, no request', async () => {
    // A file without the dataset placeholder: the page's injectJson puts the dataset before <div id="root">.
    const older = newFile.replace(/\s*<script id="fairdraw-dataset" type="application\/json">null<\/script>/, '');
    expect(older).not.toContain('id="fairdraw-dataset"');
    const draw = BORDER_DRAWS['borders v4'];
    const path = download(older, 'new-older', draw, NATURAL_EARTH());
    expect(readFileSync(path, 'utf8')).toMatch(/<script id="fairdraw-dataset" type="application\/json">\{[\s\S]*?<\/script><div id="root">/);
    const r = await open(path, { offline: true, paste: draw });
    expect(r.verdict).toBe('verified');
    expect(r.coordinates).toEqual(await drawn(draw));
    expect(r.requests).toEqual([]);
  });

  it("online with the network blocked: it asks the relays for the draw's rounds and nothing else, then asks for them by hand", async () => {
    const r = await open(download(newFile, 'new-online', LINES), { offline: false });
    expect(r.verdict).toBe('manual');
    expect(r.requests.length).toBeGreaterThan(0);
    const rounds = new Set(contractRounds(LINES).map(String));
    for (const url of r.requests) {
      const m = url.match(/^https:\/\/(api\.drand\.sh|api2\.drand\.sh|api3\.drand\.sh|drand\.cloudflare\.com)\/v2\/chains\/[0-9a-f]{64}\/rounds\/(\d+)$/);
      expect(m, url).not.toBeNull();
      expect(rounds.has(m![2]), url).toBe(true);
    }
  });
});

it('the draws the checks verify are synthetic, drawn long ago (no real round)', () => {
  for (const [, d] of PROOFS) expect(d.seed).toMatch(/^synthetic /);
  for (const [, d] of PROOFS) expect(Date.parse(d.target.drawTimeUtc)).toBe(Date.parse(PAST));
  expect(Date.parse(DRAW.target.drawTimeUtc)).toBeLessThan(Date.UTC(2026, 6, 1));
});
