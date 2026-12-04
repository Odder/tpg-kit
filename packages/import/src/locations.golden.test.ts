// The location identifier, the land check and the share template against the recording, over
// @tpg-kit/geodata's real maps (locations.golden.test-utils.ts says how it's made): each section's
// line count and digest, and how the generated points' answers fall (sea, one country, several
// claimants, no claimant).
import { decodeGeoMap, geocoderFromData, indexPolygons } from '@tpg-kit/geocoder';
import { describe, expect, it, vi } from 'vitest';
import { readGeodata as read } from './geodata.test-utils';
import { BASE, type Line, type Load, disputedBoxes, runScript } from './locations.golden.test-utils';
import { digestGoldens } from '../../../tooling/vitest/digests.test-utils';

// @tpg-kit/base's perf timers become the script's recorder for every module that imports them (the
// geocoder's loadGeocoder timer too), as the timers did in the recording. The rest of base is real.
const sink = vi.hoisted(() => ({ line: null as Line | null }));
vi.mock('@tpg-kit/base', async (importOriginal) => {
  const real = await importOriginal<typeof import('@tpg-kit/base')>();
  const { perfRecorder } = await import('./locations.golden.test-utils');
  const line: Line = (text) => {
    if (!sink.line) throw new Error('perf: no scenario');
    sink.line(text);
  };
  return { ...real, ...perfRecorder(() => line) };
});

// Fresh modules per scenario, with the platform installed as an app does (no worker client: the maps
// decode on this thread, as they did in the recording with no window).
const load: Load = async ({ source, fetch, line }) => {
  vi.resetModules();
  sink.line = line;
  const geocoder = await import('@tpg-kit/geocoder');
  geocoder.setGeocoderPlatform({ baseUrl: BASE, fetch, source: () => source });
  return { ...(await import('./location-identifier')), ...(await import('./land')), ...(await import('./tpg-template')) };
};

const golden = digestGoldens(import.meta.url);

describe('the location identifier, the land check and the share template, against the recording', () => {
  it('give the recorded answers, keys, mutations, verdicts, texts, fetches, timers and console lines', async () => {
    const territories = read('geocoding/territories.bin');
    if (!territories) throw new Error('no country map');
    const boxes = disputedBoxes(geocoderFromData(indexPolygons(decodeGeoMap(territories))));
    expect(boxes).toHaveLength(74);
    golden.check(await runScript(load, read, boxes), 'GOLDEN');
  }, 120_000); // about 4 s alone; leave room under ci:local's parallel load
});
