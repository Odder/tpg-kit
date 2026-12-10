// What the Explorer does that its golden can't show: state that starts over when what it follows
// changes, and only then. Each test plays the page as explorer.equivalence.test.tsx does (the same
// world, probes and mocks) and reads the one thing it is about:
// - the submission picked ends with the rows that number it (another import numbers them anew);
// - the camera frames a new import's submissions, as the page opens on them;
// - a highlight ends when the query changes under it (a row hovered, then clicked);
// - the countries start over, "working out", for a new index, and an alias change, which moves
//   nobody, works none of them out again.
import { describe, expect, it, vi } from 'vitest';
import { pinDefaultLocale, syntheticIndex } from '../../../packages/explorer/src/golden.test-utils';
import { type Case, click, type Log, play, type Step, typeInto } from '../../../tooling/vitest/equiv.test-utils';
import { now, pageCase, step } from './cases.test-utils';
import { onTheTestSite, portKit } from './equivalence.test-utils';
import { INDEX } from './explorer.cases.test-utils';
import { onDot, tilesIn } from './map-probe.test-utils';
import type { Setup, World } from './tracker.world.test-utils';

/** The countries' boundaries: the world's, ready at once, with a load held while a test says so. */
const boundaries = vi.hoisted(() => ({ held: false, waiting: [] as (() => void)[] }));
vi.mock('@tpg-kit/shell/tracker', async () => (await import('./tracker.mocks.test-utils')).trackerMock());
vi.mock('@tpg-kit/shell/settings', async () => (await import('./tracker.mocks.test-utils')).settingsMock());
vi.mock('@tpg-kit/geocoder', async (o) => {
  const mock = await (await import('./tracker.mocks.test-utils')).geocoderMock(await o());
  return {
    ...mock,
    loadGeocoder: async () => {
      const ok = await mock.loadGeocoder();
      if (boundaries.held) await new Promise<void>((done) => boundaries.waiting.push(done));
      return ok;
    },
  };
});
vi.mock('./explorer/tile-client', async () => (await import('./tracker.mocks.test-utils')).tileClientMock());
vi.mock('maplibre-gl', async () => (await import('./tracker.mocks.test-utils')).maplibreMock());
vi.mock('@tpg-kit/map', async (o) => (await import('./tracker.mocks.test-utils')).mapMock(await o()));

const unpin = pinDefaultLocale();
const { default: TrackerExplorer } = await import('./TrackerExplorer');
const kit = portKit({ TrackerExplorer });
onTheTestSite({ proximity: false, unpin });

/** Another import: the same shape, other players in other places. */
const OTHER = syntheticIndex({ seed: 65, players: 10, games: 3, seasons: 2, rounds: 4, ranked: 0.6, turnout: 0.7 });

const page = (url: string, steps: (world: () => World) => Step[], setup: Setup = {}): Case =>
  pageCase(kit, 'TrackerExplorer', url, { url, index: INDEX, ...setup }, steps);
/** A step that logs what `read` says, as `<name>: <what>`. */
const note = (name: string, read: () => string): Step => ({ name, act: (log: Log) => log(`${name}: ${read()}`) });
const notes = (log: string[]) => log.filter((l) => /^[^:]+: /.test(l) && !l.startsWith('map: ') && !/^(tiles|location|loadGeocoder|initTracker)\b/.test(l));
const words = (e: Element | null | undefined) => (e?.textContent ?? '').replace(/\s+/g, ' ').trim();

/** Where the map is asked to look: the probe's camera props. */
const camera = () => {
  const props = JSON.parse(document.querySelector('[data-probe="Map"]')?.getAttribute('data-props') ?? '{}');
  return JSON.stringify({ flyToBounds: props.flyToBounds ?? null, flyTo: props.flyTo ?? null });
};
/** The panel's list, its first words. */
const placesList = () => words(document.querySelector('div.overflow-y-auto.min-h-0.flex-1')).slice(0, 80);
const letIn = () => {
  boundaries.held = false;
  for (const done of boundaries.waiting.splice(0)) done();
};

describe('the Explorer starts over what follows something, and only then', () => {
  it('drops the submission picked when its rows are numbered anew', async () => {
    const { log } = await play(
      page('/tracker/explore', (world) => [
        step("the new paint's tiles are in", () => tilesIn('explorer-submissions-b')),
        step('click a dot', () => onDot('click', 5)),
        note('picked', () => (document.querySelector('[title="Open this round"]') ? 'the strip' : 'no strip')),
        // Another import: its rows are numbered from 0 too, and its row 5 is someone else's submission.
        step('another import', () => world().setIndex(OTHER)),
        note('after', () => (document.querySelector('[title="Open this round"]') ? 'the strip' : 'no strip')),
      ]),
    );
    expect(notes(log)).toEqual(['picked: the strip', 'after: no strip']);
  });

  it('frames a new import as it opens on one', async () => {
    const { log: fresh } = await play(page('/tracker/explore', () => [note('camera', camera)], { index: OTHER }));
    const { log } = await play(
      page('/tracker/explore', (world) => [note('camera', camera), step('another import', () => world().setIndex(OTHER)), note('camera', camera)]),
    );
    const [opened, imported] = notes(log);
    expect(imported).not.toBe(opened);
    expect(imported).toBe(notes(fresh)[0]);
  });

  it('ends a highlight when the query changes under it', async () => {
    const { log } = await play(
      page('/tracker/explore', () => [
        step('hover the first player', () => document.querySelector('div[role="button"][title^="Look at "]')?.dispatchEvent(new MouseEvent('mouseenter'))),
        note('hovered', () => 'look'),
        // The click narrows the query to that player, and the list goes with the pointer still on it.
        step('click them', () => (document.querySelector('div[role="button"][title^="Look at "]') as HTMLElement).click()),
        note('their card', () => 'look'),
      ]),
    );
    // The highlight's data as last set before each look: whether it rings any submission.
    let rings = 'never set';
    const seen: string[] = [];
    for (const line of log) {
      const set = /^map: source explorer-highlight\.setData (.*)$/.exec(line);
      if (set) rings = set[1].includes('"f":0') ? 'some' : 'none';
      else if (line.endsWith(': look')) seen.push(`${line.slice(0, -': look'.length)}: ${rings}`);
    }
    expect(seen).toEqual(['hovered: some', 'their card: none']);
  });

  it('works the countries out again for a new index, "working out" until they are in', async () => {
    const { log } = await play(
      page('/tracker/explore?l=places', (world) => [
        note('opened', placesList),
        step('another import, its boundaries on their way', () => {
          boundaries.held = true;
          world().setIndex(OTHER);
        }),
        note('imported', placesList),
        step('the boundaries are in', letIn),
        note('in', placesList),
      ]),
    );
    const [opened, imported, done] = notes(log);
    expect(opened).not.toMatch(/Working out|aren't available/);
    expect(imported).toMatch(/Working out which country every submission is in…$/);
    expect(done).not.toMatch(/Working out|aren't available/);
    expect(log.filter((l) => l === 'loadGeocoder')).toHaveLength(2);
  });

  it('keeps the countries through an alias change, which moves nobody', async () => {
    // A country's submissions wait for the countries ("Working out countries…" in the summary). The
    // results are folded: an alias change builds every list anew (the lists' own matter).
    const summary = () => [...document.querySelectorAll('span.truncate')].map(words).find((t) => / · |^Working out/.test(t)) ?? 'none';
    const { log } = await play(
      page('/tracker/explore', (world) => [
        now('type "country"', () => typeInto(document.querySelector('input[placeholder="Search players, games or places"]'), 'country')),
        step('a country', () => {
          const label = [...document.querySelectorAll('div.group div.text-sm')].find((e) => words(e).includes('Country'));
          click(label?.closest('div.group') ?? null);
        }),
        step('fold the results', () => click(document.querySelector('[title="Hide the results"]'))),
        note('a country', summary),
        step('the aliases change', () => {
          boundaries.held = true;
          world().changeAliases((a) => ({ ...a }));
        }),
        note('after', summary),
        step('let anything held go', letIn),
      ]),
    );
    const [country, after] = notes(log);
    expect(country).toMatch(/^a country: \d+ players? · \d+ submissions? · \d+ rounds?$/);
    expect(after.slice('after: '.length)).toBe(country.slice('a country: '.length));
    expect(log.filter((l) => l === 'loadGeocoder')).toHaveLength(1);
  });
});
