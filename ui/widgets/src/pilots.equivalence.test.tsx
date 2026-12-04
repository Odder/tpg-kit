// The pilots against their goldens (D44): every case in pilots.cases.test-utils.tsx must record
// exactly what the goldens hold (__fixtures__/pilots-goldens.json): the same <body> after
// every step, Portals included, the same body style, the same callback calls and the same
// localStorage. The pilots read no services, so no case needs a provider.
import { describe, expect, it } from 'vitest';
import goldenFile from './__fixtures__/pilots-goldens.json';
import { distinctFrames, firstDifference, fromGoldens, type Goldens, play, expectSource, goldenRecorder, recording, RUNS } from './equiv.test-utils';
import { cases } from './pilots.cases.test-utils';
import { kit } from './pilots.kit.test-utils';

const goldens = goldenFile as unknown as Goldens;
const all = cases(kit);
const recorder = goldenRecorder(import.meta.url, './__fixtures__/pilots-goldens.json', { ids: all.map((c) => c.id), format: RUNS });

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

  it('cover every pilot', () => {
    const names = new Set(all.map((c) => c.id.split(/[ :]/)[0]));
    expect([...names].sort()).toEqual([
      'AddPointModal',
      'AirgapBadge',
      'BackendSuggestionModal',
      'EntropyProgress',
      'ManualBeacon',
      'VoronoiWarningModal',
      'useVoronoiGate',
    ]);
  });
});

describe('each component renders and behaves as recorded', () => {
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
    });
});
