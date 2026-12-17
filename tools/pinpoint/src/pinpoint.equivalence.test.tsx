// The Pinpoint page against its golden (D44): every case in pinpoint.cases.test-utils.tsx, played on
// the page, must record exactly what the golden holds (__fixtures__/pinpoint-goldens.json): the same
// <body> after every step, the same calls on the map, the same object URLs, clipboard writes and
// downloads, and the same localStorage.
//
// Set up as when recorded: Date frozen at CLOCK, in UTC (the JSON export's name has the local time); 'maplibre-gl' is ui/map's recording fake (with a
// Marker's getElement, maplibre.test-utils.ts); @tpg-kit/map's Map is the cases' probe over
// @tpg-kit/map's own MapContext (the rest of the package as it is); @tpg-kit/shell/markdown's
// renderer is the cases' probe. The site's photo decoder (photoDecoder(), D41) is a logged stand-in:
// a JPEG opens natively and never reaches it, which photo-decoder.test.tsx checks the other way.
// The installed site is Cellery's, by name: the maths report signs with installedSite().name.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  firstDifference,
  fromGoldens,
  type Goldens,
  play,
  expectSource,
  goldenRecorder,
  RECORDED_VERSIONS,
  RECORDED_WITH,
  recording,
  RUNS,
} from '../../../tooling/vitest/equiv.test-utils';
import goldenFile from './__fixtures__/pinpoint-goldens.json';
import Pinpoint from './Pinpoint';
import { CLOCK, cases, grouped } from './pinpoint.cases.test-utils';

const decodes = vi.hoisted(() => ({ calls: [] as string[] }));
vi.mock('maplibre-gl', () => import('./maplibre.test-utils'));
vi.mock('@tpg-kit/map', async (importOriginal) => {
  const map = await importOriginal<typeof import('@tpg-kit/map')>();
  const { makeMapProbe } = await import('./map-probe.test-utils');
  return { ...map, Map: makeMapProbe(map.MapProvider) };
});
vi.mock('@tpg-kit/shell/markdown', () => import('./markdown-probe.test-utils'));
vi.mock('@tpg-kit/shell', async (importOriginal) => ({ ...(await importOriginal<object>()), installedSite: () => ({ name: "Cellery's TPG Tools" }) }));
vi.mock('@tpg-kit/shell/photos', () => ({
  photoDecoder: () => async (kind: string) => {
    decodes.calls.push(kind);
    throw new Error('no decoding in these cases');
  },
}));

const goldens = goldenFile as unknown as Goldens;
const all = cases({ Pinpoint });
const recorder = goldenRecorder(import.meta.url, './__fixtures__/pinpoint-goldens.json', {
  ids: all.map((c) => c.id),
  format: RUNS,
  recordedWith: RECORDED_WITH,
});

let tz: string | undefined;
beforeAll(() => {
  tz = process.env.TZ;
  process.env.TZ = 'UTC';
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(CLOCK);
});
afterAll(() => {
  vi.useRealTimers();
  if (tz === undefined) delete process.env.TZ;
  else process.env.TZ = tz;
});

describe.skipIf(recording())('the goldens', () => {
  it('carry their source and the versions they were recorded with', () => {
    expectSource(goldens.source);
    expect(goldens.recordedWith).toEqual(RECORDED_VERSIONS);
  });

  it('hold one recording per case, no more and no fewer', () => {
    expect(Object.keys(goldens.cases)).toEqual(all.map((c) => c.id));
  });

  it('show the states the brief names: a photo, pins, a line, a solve, the maths and the photo info', () => {
    const at = (id: string, step: string) => {
      const run = fromGoldens(goldens, all.find((c) => c.id.startsWith(id))!.id)!;
      return run.frames.find((f) => f.step === step)!.dom;
    };
    expect(at('empty', 'mount')).toContain('"Drop a photo here, or click to browse"');
    expect(at('empty', 'a text file is picked')).toContain('"That doesn\'t look like an image file."');
    expect(at('a photo opened', 'a photo is opened')).toContain('"FOV 69.4°"');
    expect(at('pins placed', 'a click on the photo places it: two landmarks, a line')).toContain(
      '"Two landmarks narrow it to the red line — add a third to pin the exact spot"',
    );
    const solved = at('a solve', 'a saved session is imported: the scene, solved');
    expect(solved).toContain('"Camera position"');
    expect(solved).toContain('"55.676095, 12.568124"');
    expect(at('the maths modal', 'Show me the maths')).toContain('<pre data-probe="renderMathMarkdown">');
    expect(at('the photo info modal', 'the photo info chip')).toContain('"FocalLengthIn35mmFormat"');
  });
});

describe('the page records what the golden holds', () => {
  for (const c of all) {
    it(c.id, async () => {
      const got = grouped(await play(c));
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
