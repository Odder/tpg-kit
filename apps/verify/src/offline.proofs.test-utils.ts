// The synthetic proofs the offline verifier's tests verify, and a verify page's download of them: the
// equivalence cases (offline.cases.test-utils.tsx, in jsdom) and the browser check
// (offline.browser.test.ts, the built files in Chromium) use the same ones. Contracts built with
// @tpg-kit/fairdraw's buildContract, pinned to an algorithm id,
// drawn at a time whose drand rounds the tests' fake relays answer with made-up signatures
// (randomness = SHA-256(signature); nothing checks the BLS signature). No real round, no real draw.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { buildContract, bytesToHex, type FairDrawContract, sha256, utf8 } from '@tpg-kit/fairdraw';
import type { GenerationSettings } from '@tpg-kit/targets';
import VERIFY_HTML_TEXT from './verify.html?raw';

/** This app's verify.html, the file the build fills with its code (its placeholders null). */
export const VERIFY_HTML: string = VERIFY_HTML_TEXT;

/** Long ago (a drand round the fake relays answer), and an hour after the cases' clock, 2030-03-14T12:00:00Z (the draw is still to come). */
export const PAST = '2026-06-01T10:00:00Z';
export const FUTURE = '2030-03-14T13:00:00Z';

export const gen = (g: Partial<GenerationSettings>): GenerationSettings => ({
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
export const contract = (algo: string, input: Parameters<typeof buildContract>[0]): FairDrawContract => ({ ...buildContract(input), algo });

/** The draw most cases verify: two points anywhere, drawn by v4. */
export const DRAW = contract('tpg-gen.v4', { drawTimeUtc: PAST, seed: 'synthetic offline round 1', generation: gen({}) });
/** One draw under each generation algorithm id: v1 to v5, and one no verifier knows. */
export const ALGO_DRAWS: Record<string, FairDrawContract> = Object.fromEntries(
  ['tpg-gen.v1', 'tpg-gen.v2', 'tpg-gen.v3', 'tpg-gen.v4', 'tpg-gen.v5', 'tpg-gen.v9'].map((algo) => [
    algo,
    contract(algo, { drawTimeUtc: PAST, seed: 'synthetic offline algorithms', generation: gen({ minSeparationKm: 500 }) }),
  ]),
);
/** Three rounds mixed, one line. */
export const LINES = contract('tpg-gen.v4', {
  drawTimeUtc: PAST,
  seed: 'synthetic offline lines',
  roundCount: 3,
  generation: gen({ targetMode: 'line', targetCount: 1, minLineLengthKm: 800, maxLineLengthKm: 2000 }),
});
/** Still to come: three circles, three rounds. */
export const CIRCLES = contract('tpg-gen.v4', {
  drawTimeUtc: FUTURE,
  seed: 'synthetic offline circles',
  roundCount: 3,
  generation: gen({ targetMode: 'circle', targetCount: 3, circleRadiusKm: 400 }),
});
/** Inside one country's borders, and over land: draws that need the boundaries dataset, at each algorithm id that reads it. */
export const BORDER_DRAWS: Record<string, FairDrawContract> = {
  'borders v4': contract('tpg-gen.v4', { drawTimeUtc: PAST, seed: 'synthetic offline borders', generation: gen({ area: 'countries', countryCodes: ['FR'] }) }),
  'land v4': contract('tpg-gen.v4', { drawTimeUtc: PAST, seed: 'synthetic offline land', generation: gen({ area: 'land', targetCount: 3 }) }),
  'land v5': contract('tpg-gen.v5', { drawTimeUtc: PAST, seed: 'synthetic offline land', generation: gen({ area: 'land', targetCount: 3 }) }),
};

/** The Natural Earth file a boundaries draw is committed against (@tpg-kit/geodata's). */
let naturalEarth: string | null = null;
export const NATURAL_EARTH = () =>
  (naturalEarth ??= readFileSync(createRequire(import.meta.url).resolve('@tpg-kit/geodata/data/countries-10m.geojson'), 'utf8'));

/** A made-up quicknet signature for a round (48 bytes): the fake relays' answer. */
export function signature(round: number): string {
  return bytesToHex(sha256(utf8(`synthetic offline round ${round}`))) + bytesToHex(sha256(utf8(`synthetic offline round ${round}, second half`))).slice(0, 32);
}

/** What a relay's /v2/chains/<chain>/rounds/<n> page shows: what a person pastes by hand. */
export const roundPage = (round: number) => JSON.stringify({ round, signature: signature(round) });

/**
 * A verify page's download: the placeholder swapped for its payload, or for an older file injected
 * before the app root. tools/verify's Verify.tsx's, word for word: offline.equivalence.test.tsx
 * checks the two still say the same. It swaps with a replacer, so a `$&` or `$'` in the payload goes
 * in as written.
 */
export function injectJson(html: string, id: string, json: string): string {
  // <-escape so the payload can never terminate the script tag early.
  const filled = `<script id="${id}" type="application/json">${json.replace(/</g, '\\u003c')}</script>`;
  const placeholder = new RegExp(`<script id="${id}" type="application/json">null</script>`.replace(/[/]/g, '\\/'));
  // A replacer, not a string: a `$&` or `$'` in the payload (a draw's note) goes in as written.
  return placeholder.test(html) ? html.replace(placeholder, () => filled) : html.replace('<div id="root">', () => `${filled}<div id="root">`);
}

/** The file a verify page hands out for a draw: verify.html with the draw, and the dataset when it has one. */
export function fill(c: FairDrawContract, dataset?: string, html = VERIFY_HTML): string {
  let out = injectJson(html, 'fairdraw-contract', JSON.stringify(c));
  if (dataset !== undefined) out = injectJson(out, 'fairdraw-dataset', dataset);
  return out;
}

/** A placeholder's text in a file, as the browser reads it (a script's text is raw: no entities), or null when it has none. */
export function placeholderText(html: string, id: string): string | null {
  const m = html.match(new RegExp(`<script id="${id}" type="application/json">([\\s\\S]*?)</script>`));
  return m ? m[1] : null;
}
