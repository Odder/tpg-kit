// The map widgets against their goldens (D44): every case in maps.cases.test-utils.tsx, played over
// the mock services and @tpg-kit/map/mock's settings, must record exactly what the goldens hold
// (__fixtures__/maps-goldens.json): the same <body> after every step, Portals included, the same body style,
// the same log (every call the components made of MapLibre's recording fake, in order, and the
// callbacks) and the same localStorage.
//
// Set up as when recorded: 'maplibre-gl' is ui/map's recording fake; the map components see a
// desktop (set before they're imported: they read it when their modules load); the country map is
// loaded from @tpg-kit/geodata first (the context menu's place labels); Date is frozen at the mock's
// epoch. GamesMap's three theme colours are the tokens' constants (D38), so no channels are needed
// here.
//
// Two decisions are pinned on their own below too:
// - D54: CommunityMap's count badge sits at the bottom left, clear of the map's own buttons.
// - D55: MapPreviewModal's map fits the Modal's scroll body under 768 px (its max-height less its
//   bottom padding), and is `md:h-[calc(95vh-4rem)]` from md up.
import { MOCK_EPOCH } from '@tpg-kit/client/mock';
import { loadGeocoder, setGeocoderPlatform } from '@tpg-kit/geocoder';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { maps } from '../../map/src/fake-maplibre.test-utils';
import goldenFile from './__fixtures__/maps-goldens.json';
import { distinctFrames, firstDifference, fromGoldens, type Goldens, play, expectSource, goldenRecorder, recording, RUNS } from './equiv.test-utils';
import { DATA_URL, geodataFetch } from './geodata.test-utils';
import { CLOCK, cases, groupDigits, setDesktop } from './maps.cases.test-utils';

vi.mock('maplibre-gl', async () => await import('../../map/src/fake-maplibre.test-utils'));

setDesktop();
const { kit } = await import('./maps.kit.test-utils');

const goldens = goldenFile as unknown as Goldens;
const all = cases(kit);
const recorder = goldenRecorder(import.meta.url, './__fixtures__/maps-goldens.json', { ids: all.map((c) => c.id), format: RUNS });
const fetch = geodataFetch();

/** The count badge's style, and its opening line at the bottom left (D54). */
const BADGE_STYLE = 'px-2.5 py-1 rounded-md bg-bg-primary/80 backdrop-blur-sm border border-white/10 text-xs text-text-secondary pointer-events-none';
const BADGE = `<div class="absolute bottom-2 left-2 ${BADGE_STYLE}">`;
/** The cases whose recordings show the badge. */
const SHOW_THE_BADGE = [
  'CommunityMap: the count badge',
  'CommunityMap: following its points (fewer, one, none, back)',
  'MapPreviewModal: open, then closed with ×',
  'MapPreviewModal: closed with Escape',
  'MapPreviewModal: closed from the backdrop',
  'MapPreviewModal: opened later, closed, opened again',
];
/** MapPreviewModal's map: CommunityMap's wrapper with the modal's size, its opening line (D55). */
const MAP_SIZE = 'h-[calc(90vh-4rem-env(safe-area-inset-bottom,0px))] md:h-[calc(95vh-4rem)]';
const MAP = `<div class="relative overflow-hidden rounded-lg border border-white/10 w-full ${MAP_SIZE}">`;
/** The cases whose recordings show the modal's map (the open modal, with points or none). */
const SIZE_THE_MAP = [
  'MapPreviewModal: open, then closed with ×',
  'MapPreviewModal: closed with Escape',
  'MapPreviewModal: closed from the backdrop',
  'MapPreviewModal: open with no points',
  'MapPreviewModal: opened later, closed, opened again',
];
const lineCount = (dom: string, line: string) => dom.split('\n').filter((l) => l.trim() === line).length;

beforeAll(async () => {
  setGeocoderPlatform({ baseUrl: DATA_URL, fetch });
  expect(await loadGeocoder()).toBe(true);
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(CLOCK);
}, 120_000);
afterAll(() => {
  vi.useRealTimers();
  setGeocoderPlatform(null);
});

describe.skipIf(recording())('the goldens', () => {
  it('carry their source and the versions they were recorded with', () => {
    expectSource(goldens.source);
    expect(goldens.recordedWith).toEqual({
      'solid-js': '1.9.10',
      jsdom: '25.0.1',
      'vite-plugin-solid': '2.11.10',
      vitest: '4.0.16',
      'babel-preset-solid': '1.9.10',
    });
  });

  it('hold one recording per case, no more and no fewer', () => {
    const ids = all.map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(Object.keys(goldens.cases)).toEqual(ids);
  });

  it('cover the three components', () => {
    expect([...new Set(all.map((c) => c.id.split(':')[0]))].sort()).toEqual(['CommunityMap', 'GamesMap', 'MapPreviewModal']);
  });

  it('show the map: the medals, the accents and the target in the paint, the arcs, the theme, the camera', () => {
    const log = Object.values(goldens.cases).flatMap((c) => c.log);
    const colours = (re: RegExp) => [...new Set(log.flatMap((l) => [...l.matchAll(re)].map((m) => m[1])))].sort();
    // the pins' groups: the medals, the field's blue, pending orange, and the explicit colours
    expect(colours(/"groupId":"games-field-(#[0-9a-f]{6})"/g)).toEqual([
      '#10b981',
      '#22d3ee',
      '#3b82f6',
      '#cbd5e1',
      '#d8a373',
      '#ec4899',
      '#f97316',
      '#fcd34d',
    ]);
    expect(colours(/games-arc-[^"]*-arc-layer","type":"line","source":"[^"]*","paint":\{"line-color":"(#[0-9a-f]{6})"/g)).toEqual([
      '#3b82f6',
      '#cbd5e1',
      '#d8a373',
      '#fcd34d',
    ]);
    expect(log.filter((l) => l.startsWith('map addLayer {"id":"games-target-layer"')).every((l) => l.includes('"circle-color":"#ef4444"'))).toBe(true);
    expect(colours(/"id":"community-preview-points-layer".*?"circle-color":"(#[0-9a-f]{6})"/g)).toEqual(['#0ea5e9', '#3b82f6', '#e11d48']);
    expect(log.some((l) => /^map Map#1\.fitBounds /.test(l))).toBe(true);
    expect(log.filter((l) => l === 'onClose').length).toBe(5);
  });

  it('show no number at 1,000 or more (toLocaleString() would make them depend on the machine)', () => {
    const text = JSON.stringify(goldens);
    expect(text.match(/\d[.,  ]\d{3} km/g)).toBeNull();
  });

  it('hold no run of 12 digits or more: the arcs’ points are written in groups of six, exactly', () => {
    expect(JSON.stringify(goldens).match(/\d{12,}/g)).toBeNull();
    expect(groupDigits('[0.0140438233282793,51.505] 123456789012 12345678901')).toBe('[0.014043_823328_2793,51.505] 123456_789012 12345678901');
  });

  it('ran on the mock’s clock', () => {
    expect(CLOCK).toBe(MOCK_EPOCH);
    expect(Date.now()).toBe(MOCK_EPOCH);
  });

  it('show the badge at the bottom left, in its six cases only, once a frame (D54)', () => {
    const showing = all.filter((c) => fromGoldens(goldens, c.id)!.frames.some((f) => f.dom.includes(BADGE_STYLE))).map((c) => c.id);
    expect(showing).toEqual(SHOW_THE_BADGE);
    for (const id of SHOW_THE_BADGE)
      for (const f of fromGoldens(goldens, id)!.frames)
        if (f.dom.includes(BADGE_STYLE)) expect([f.dom.split(BADGE_STYLE).length - 1, lineCount(f.dom, BADGE)], `${id}: ${f.step}`).toEqual([1, 1]);
  });

  it('show the modal’s map at its size, in its five cases only, once a frame (D55)', () => {
    const showing = all.filter((c) => fromGoldens(goldens, c.id)!.frames.some((f) => f.dom.includes(MAP_SIZE))).map((c) => c.id);
    expect(showing).toEqual(SIZE_THE_MAP);
    for (const id of SIZE_THE_MAP)
      for (const f of fromGoldens(goldens, id)!.frames)
        if (f.dom.includes(MAP_SIZE)) expect([f.dom.split(MAP_SIZE).length - 1, lineCount(f.dom, MAP)], `${id}: ${f.step}`).toEqual([1, 1]);
  });
});

describe('each component renders and behaves as recorded', () => {
  it('sees a desktop, and MapLibre is the recording fake', async () => {
    expect('ontouchstart' in window || navigator.maxTouchPoints > 0).toBe(false);
    const c = all.find((x) => x.id === 'GamesMap: the target only, before any submission');
    await play(c!);
    expect(maps.length).toBe(1);
  });

  for (const c of all)
    it(c.id, async () => {
      const got = await play(c);
      if (recorder.record(c.id, got)) return;
      const want = fromGoldens(goldens, c.id);
      expect(want, 'a golden for this case').toBeDefined();
      expect(firstDifference(want!, got)).toBeNull();
      // The same frames step for step: a script that changed the DOM in the recording changes it
      // here too.
      expect(distinctFrames(got)).toBe(distinctFrames(want!));
    }, 20_000);
});
