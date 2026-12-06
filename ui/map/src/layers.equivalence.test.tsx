// Each layer against its golden, on desktop: the cases (layers.cases.test-utils.tsx) played over
// the recording MapLibre must give exactly the recorded trace, which the goldens hold as
// [lines, digest] (__fixtures__/layers-goldens.json). The touch cases are in
// layers-touch.equivalence.test.tsx, which loads the layers with touch on.
//
// With MAP_TRACE_DIR set, a case that differs writes its trace there.
import { describe, expect, it, vi } from 'vitest';
import goldens from './__fixtures__/layers-goldens.json';
import { cases } from './layers.cases.test-utils';
import { dump, fileOrder, LINES, play, setTouch } from './layers.harness.test-utils';
import { expectSource, goldenRecorder, type Provenance, RECORDED_VERSIONS, RECORDED_WITH, recording, withoutMeta } from './equiv.test-utils';

vi.mock('maplibre-gl', async () => await import('./fake-maplibre.test-utils'));
vi.mock('@tpg-kit/geo-wasm', async () => (await import('./fake-wasm.test-utils')).newGeoWasm());

// jsdom has an ontouchstart on window: take it away before the layers are loaded (they read it then).
setTouch(false);
const { kit } = await import('./layers.kit.test-utils');

const GOLDENS = goldens as unknown as Record<string, [number, string]>;
const mine = cases.filter((c) => !c.touch);
/** Records this file's cases; the touch ones are the other file's. */
const recorder = goldenRecorder(import.meta.url, './__fixtures__/layers-goldens.json', {
  ids: mine.map((c) => c.id),
  shared: fileOrder(cases),
  format: LINES,
  recordedWith: RECORDED_WITH,
});

describe('the layers on desktop, against the recording', () => {
  it('the layers see a desktop', () => {
    expect('ontouchstart' in window || navigator.maxTouchPoints > 0).toBe(false);
  });

  it.skipIf(recording())('the golden carries its source and the versions it was recorded with', () => {
    const { source, recordedWith } = goldens as unknown as Provenance;
    expectSource(source);
    expect(recordedWith).toEqual(RECORDED_VERSIONS);
  });

  it.skipIf(recording())('every case has a golden, and every golden a case', () => {
    expect(Object.keys(withoutMeta(GOLDENS)).sort()).toEqual(cases.map((c) => c.id).sort());
  });

  for (const c of mine) {
    it(c.id, async () => {
      const got = await play(kit, c);
      if (recorder.record(c.id, [got.lines, got.digest])) return;
      if (got.digest !== GOLDENS[c.id]?.[1]) dump(c.id, got.text);
      expect([got.lines, got.digest]).toEqual(GOLDENS[c.id]);
    });
  }
});
