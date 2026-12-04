// The Star Pinpoint page against its golden (D44), without a plate solve: every case in
// star-pinpoint.cases.test-utils.tsx, played on the page, must record exactly what the golden holds
// (__fixtures__/star-pinpoint-goldens.json): the same <body> after every step, the same messages to
// the star Worker, the same calls on the map, the same object URLs and fetches, and the tab's title.
//
// Set up as when recorded: Date frozen at CLOCK; 'maplibre-gl' is ui/map's recording fake; @tpg-kit/map's
// Map is the cases' probe over @tpg-kit/map's own MapContext; the star Worker is the cases' fake (the
// global the page's `new Worker(new URL('./sky.worker.ts', …))` meets). The site is named as Cellery
// is (installedSite().name, which the page's usePageTitle takes), and its photo decoder
// (photoDecoder(), D41) is a logged stand-in a JPEG never reaches.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { firstDifference, fromGoldens, type Goldens, play, expectSource, goldenRecorder, recording, RUNS } from '../../../tooling/vitest/equiv.test-utils';
import goldenFile from './__fixtures__/star-pinpoint-goldens.json';
import StarPinpoint from './StarPinpoint';
import { CLOCK, cases } from './star-pinpoint.cases.test-utils';

const decodes = vi.hoisted(() => ({ calls: [] as string[] }));
vi.mock('maplibre-gl', () => import('../../../ui/map/src/fake-maplibre.test-utils'));
vi.mock('@tpg-kit/map', async (importOriginal) => {
  const map = await importOriginal<typeof import('@tpg-kit/map')>();
  const { makeMapProbe } = await import('./map-probe.test-utils');
  return { ...map, Map: makeMapProbe(map.MapProvider) };
});
vi.mock('@tpg-kit/shell', () => ({ installedSite: () => ({ name: "Cellery's TPG Tools" }) }));
vi.mock('@tpg-kit/shell/photos', () => ({
  photoDecoder: () => async (kind: string) => {
    decodes.calls.push(kind);
    throw new Error('no decoding in these cases');
  },
}));

const goldens = goldenFile as unknown as Goldens;
const all = cases({ StarPinpoint });
const recorder = goldenRecorder(import.meta.url, './__fixtures__/star-pinpoint-goldens.json', { ids: all.map((c) => c.id), format: RUNS });

beforeAll(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(CLOCK);
});
afterAll(() => {
  vi.useRealTimers();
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
    expect(Object.keys(goldens.cases)).toEqual(all.map((c) => c.id));
  });

  it('show the states before a plate solve, and the star Worker spawned as a module Worker', () => {
    const run = (id: string) => fromGoldens(goldens, all.find((c) => c.id.startsWith(id))!.id)!;
    expect(run('empty').frames[0].dom).toContain('"Drop a night-sky photo here, or click to browse"');
    expect(run('empty').log).toContain("title Star Pinpoint · Cellery's TPG Tools");
    const dated = run('a dated night photo');
    // Vite serves `new Worker(new URL('./sky.worker.ts', import.meta.url), …)` as the Worker's own file.
    expect(dated.log).toContain('new Worker sky.worker.ts?worker_file&type=module {"type":"module"}');
    expect(dated.log.filter((l) => l.startsWith('worker gets ') && l.includes('"type":"analyze"'))).toHaveLength(2);
    expect(dated.frames.find((f) => f.step === 'a night photo is opened and analysed')!.dom).toContain(
      '"I found only 3 stars — I need a few more to recognise the sky."',
    );
    expect(run('the analysis fails').frames.at(-2)!.dom).toContain('"The source image could not be decoded."');
  });
});

describe('the page records what the golden holds', () => {
  for (const c of all) {
    it(c.id, async () => {
      const got = await play(c);
      if (recorder.record(c.id, got)) return;
      const want = fromGoldens(goldens, c.id);
      expect(want).toBeDefined();
      expect(firstDifference(want!, got)).toBeNull();
    });
  }

  it('opened every photo natively: the site decoder was handed over and never needed', () => {
    expect(decodes.calls).toEqual([]);
  });
});
