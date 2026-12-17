// The board's distances, in whose unit: the reader's own pick, else the unit the host gave the TPG, else
// km (@tpg-kit/shell/settings' distanceUnit). The goldens hold every page in km. Here the tabs' cases are
// all played again by a reader who picked miles, and no page may have a distance in km or metres left on
// it: not in a tooltip, a label for a screen reader or the map's point menu either. (The rest of the
// board's cases: board.units.test.tsx.)
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { distanceUnit } from '@tpg-kit/shell/settings';
import { type Case, play } from '../../../tooling/vitest/equiv.test-utils';
import { SCORED } from './board.cases.test-utils';
import { tabCases } from './board.tabs.cases.test-utils';
import { VERIFY } from './boards.site.test-utils';
import { all, patchBoard, withBoards } from './boards.world.test-utils';
import { button, type Kit, one, pageCase, press, step } from './cases.test-utils';
import { CHANNELS, onTheTestSite, portKit } from './equivalence.test-utils';
import { Leaderboard } from './Leaderboard';
import { distances, pages, pick } from './units.test-utils';

vi.hoisted(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(Date.UTC(2030, 2, 14, 12, 0, 0));
});
vi.mock('@tpg-kit/shell/api', async () => (await import('./boards.mocks.test-utils')).apiMock());
vi.mock('@tpg-kit/shell/auth', async (o) => (await import('./boards.mocks.test-utils')).authMock(await o()));
vi.mock('@tpg-kit/shell/sources', async (o) => (await import('./boards.mocks.test-utils')).sourcesMock(await o()));
vi.mock('@tpg-kit/shell/tracker', async (o) => (await import('./boards.mocks.test-utils')).trackerMock(await o()));
vi.mock('@tpg-kit/geo-wasm', async (o) => (await import('./boards.mocks.test-utils')).wasmMock(await o()));
vi.mock('@tpg-kit/shell/markdown', async () => (await import('./boards.mocks.test-utils')).markdownMock());
vi.mock('maplibre-gl', async () => (await import('./boards.mocks.test-utils')).maplibreMock());
vi.mock('@tpg-kit/map', async (o) => (await import('./boards.mocks.test-utils')).mapMock(await o()));
vi.mock('@tpg-kit/import', async (o) => (await import('./boards.mocks.test-utils')).importMock(await o()));
vi.mock('@tpg-kit/geocoder', async (o) => (await import('./boards.mocks.test-utils')).geocoderMock(await o()));

onTheTestSite([VERIFY]);
beforeAll(async () => {
  await import('./leaderboard/ScoringTab');
});
afterEach(() => pick(undefined));

const k: Kit = portKit(Leaderboard);
const playing = (c: Case) => play(c, { channels: CHANNELS });

describe('a reader who picked miles', () => {
  for (const c of tabCases(k)) {
    it(`sees no km or metres: ${c.id}`, async () => {
      pick('miles');
      expect(distances(pages(await playing(c)), 'km|m')).toEqual([]);
    });
  }

  it('types a distance in the sandbox in miles, unless they write another unit', async () => {
    pick('miles');
    const field = () => one('input[aria-label="Distance for Robin"]') as HTMLInputElement;
    const type = (value: string) => {
      field().value = value;
      field().dispatchEvent(new Event('change', { bubbles: true }));
    };
    const held: string[] = [];
    const typed = (value: string) => [step(`types ${value}`, () => type(value)), step(`after ${value}`, () => held.push(field().value))];
    await playing(
      pageCase(k, 'the sandbox in miles', { url: '/leaderboard/scored-cup/scoring', edit: withBoards(SCORED) }, () => [
        ...typed('500'),
        ...typed('100 km'),
        ...typed('1000 smoots'),
        ...typed('far away'),
      ]),
    );
    expect(held).toEqual(['500 mi', '62 mi', '1.1 mi', '1.1 mi']);
  });
});

describe("the board's unit switch", () => {
  const choose = (value: string) => {
    const select = one('select[aria-label="Distance unit"]') as HTMLSelectElement;
    select.value = value;
    select.dispatchEvent(new Event('change', { bubbles: true }));
  };
  const kept = () => JSON.parse(localStorage.getItem('tpg_settings') ?? '{}').pickedUnit;

  it('changes every distance on the page, and the setting the rest of the site reads', async () => {
    const seen: unknown[] = [];
    const run = await playing(
      pageCase(k, 'the switch', { url: '/leaderboard/scored-cup', edit: withBoards(SCORED) }, () => [
        step('miles', () => choose('miles')),
        step('kept', () => seen.push(kept())),
        step('automatic', () => choose('')),
        step('kept again', () => seen.push(kept())),
      ]),
    );
    const at = (name: string) => run.frames.find((f) => f.step === name)!.dom;
    expect([distances(at('open'), 'mi|ft'), distances(at('miles'), 'km|m'), distances(at('automatic'), 'mi|ft')]).toEqual([[], [], []]);
    expect(distances(at('miles'), 'mi|ft')).not.toEqual([]);
    expect(seen).toEqual(['miles', undefined]);
  });
});

describe('a TPG whose host counts in miles', () => {
  const inMiles = all(withBoards(SCORED), patchBoard('scored-cup', { distanceUnit: 'miles' }));
  const opened = (slug: string, edit = inMiles) =>
    pageCase(k, slug, { url: `/leaderboard/${slug}`, edit }, () => [step('the rounds', () => press(button('Rounds', { within: one('.lb-tabs') })))]);

  it('shows miles to a reader who never picked a unit, and km again on the next page', async () => {
    const dom = pages(await playing(opened('scored-cup')));
    expect(distances(dom, 'km|m')).toEqual([]);
    expect(distances(dom, 'mi|ft')).not.toEqual([]);
    expect(distanceUnit()).toBe('km');
    // The same board without the setting: km, as every board published before it.
    const plain = pages(await playing(opened('scored-cup', withBoards(SCORED))));
    expect(distances(plain, 'km|m')).not.toEqual([]);
    expect(distances(plain, 'mi|ft')).toEqual([]);
  });

  it('shows km to a reader who picked km', async () => {
    pick('km');
    const dom = pages(await playing(opened('scored-cup')));
    expect(distances(dom, 'km|m')).not.toEqual([]);
    expect(distances(dom, 'mi|ft')).toEqual([]);
  });
});
