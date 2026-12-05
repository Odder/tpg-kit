// The Explorer's hand-offs to Proximity on a site without Proximity (D45's amendment):
// link('proximity:analysis') is null there, so the hand-offs are too (explorer/links.ts), and the
// views show no "Open in Proximity" button: the round's standings, the player's card and the pair's.
// The rest of every frame is what the golden holds (explorer.equivalence.test.tsx plays the same
// cases with Proximity on the site).
//
// These cases run alone here, so the submission layer's paint versions (a counter per page load)
// aren't the recording's: the log is compared with the version numbers out.
import { describe, expect, it, vi } from 'vitest';
import { pinDefaultLocale } from '../../../packages/explorer/src/golden.test-utils';
import { fromGoldens, type Goldens, play, type Run } from '../../../tooling/vitest/equiv.test-utils';
import { recording } from '../../../tooling/vitest/goldens.test-utils';
import goldenFile from './__fixtures__/explorer-goldens.json';
import { grouped } from './cases.test-utils';
import { onTheTestSite, portKit } from './equivalence.test-utils';
import { cases } from './explorer.cases.test-utils';

vi.mock('@tpg-kit/shell/tracker', async () => (await import('./tracker.mocks.test-utils')).trackerMock());
vi.mock('@tpg-kit/shell/settings', async () => (await import('./tracker.mocks.test-utils')).settingsMock());
vi.mock('@tpg-kit/geocoder', async (o) => (await import('./tracker.mocks.test-utils')).geocoderMock(await o()));
vi.mock('./explorer/tile-client', async () => (await import('./tracker.mocks.test-utils')).tileClientMock());
vi.mock('maplibre-gl', async () => (await import('./tracker.mocks.test-utils')).maplibreMock());
vi.mock('@tpg-kit/map', async (o) => (await import('./tracker.mocks.test-utils')).mapMock(await o()));

const goldens = goldenFile as unknown as Goldens;
const unpin = pinDefaultLocale();
const { default: TrackerExplorer } = await import('./TrackerExplorer');
const all = cases(portKit({ TrackerExplorer }));
onTheTestSite({ proximity: false, unpin });

const ROUND = 'a query by game: a game, a season, a round; the round card; the next round; the standings copied';
const PLAYER = 'a query by player: the search, their card, a country, a re-used spot, the proximity link';
const PAIR = 'a pair: two players head to head, from the compare button and the search';

/** A recorded frame as the page shows it without Proximity: each link to it gone, with its icon. */
function unlinked(dom: string): string {
  const lines = dom.split('\n');
  const out: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^\s*<a [^>]*href="\/analysis\/proximity[^"]*"[^>]*>$/.test(line)) {
      const depth = line.length - line.trimStart().length;
      while (i + 1 < lines.length && lines[i + 1].length - lines[i + 1].trimStart().length > depth) i++;
      continue;
    }
    out.push(line);
  }
  return out.join('\n');
}
/** The log without the paint versions. */
const versionless = (log: string[]) => log.map((l) => l.replace(/tiles: paint \d+/g, 'tiles: paint N').replace(/tpgexplorer:\/\/\d+/g, 'tpgexplorer://N'));

describe('on a site without Proximity', () => {
  for (const id of [ROUND, PLAYER, PAIR])
    it.skipIf(recording())(`${id}: no button into Proximity, the rest as recorded`, async () => {
      const want = fromGoldens(goldens, id)!;
      const got: Run = grouped(await play(all.find((c) => c.id === id)!));
      expect(got.frames.map((f) => f.step)).toEqual(want.frames.map((f) => f.step));
      let changed = 0;
      got.frames.forEach((f, i) => {
        const old = want.frames[i].dom;
        expect(f.dom).not.toContain('/analysis/proximity');
        expect(f.dom).toBe(unlinked(old));
        if (f.dom !== old) changed++;
      });
      expect(changed).toBeGreaterThan(0);
      // The same calls; their order may differ. Since solid-js 1.9.13 a computation that reads a signal
      // twice in a row subscribes once, so the order its effects rerun in depends on what else reads the
      // same signals, and here the missing link is one of those readers.
      expect(versionless(got.log).sort()).toEqual(versionless(want.log).sort());
      expect(got.storage).toEqual(want.storage);
    });

  it.skipIf(recording())('the recorded frames have the links: the round, the player and the pair', () => {
    const has = (id: string, title: string) => want(id).some((d) => d.includes(`title="${title}"`) && d.includes('href="/analysis/proximity?'));
    const want = (id: string) => fromGoldens(goldens, id)!.frames.map((f) => f.dom);
    expect(has(ROUND, 'Open in Proximity')).toBe(true);
    expect(has(PLAYER, 'Open in Proximity')).toBe(true);
    expect(has(PAIR, 'Open both in Proximity')).toBe(true);
  });
});
