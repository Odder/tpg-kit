// The frame against its goldens, on desktop: <Map>, ContextMenu, InfoPopup, MapDisplayOptions with
// the two layer options, RoundsByServer and MapTools. The cases (frame.cases.test-utils.tsx) must
// give exactly the recording the goldens hold (__fixtures__/frame-goldens.json: each one's line
// count and digest). The touch cases are in frame-touch.equivalence.test.tsx.
//
// The context menu's labels come from the real geocoder over @tpg-kit/geodata's maps, loaded once
// before the cases. With MAP_TRACE_DIR set, a case that differs writes its recording there.
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import goldens from './__fixtures__/frame-goldens.json';
import { frameCases } from './frame.cases.test-utils';
import { playFrame } from './frame.harness.test-utils';
import { installGeocoder } from './geodata.test-utils';
import { dump, fileOrder, LINES, setTouch } from './layers.harness.test-utils';
import { expectSource, goldenRecorder, type Provenance, RECORDED_VERSIONS, RECORDED_WITH, recording, withoutMeta } from './equiv.test-utils';

vi.mock('maplibre-gl', async () => await import('./fake-maplibre.test-utils'));

// jsdom has an ontouchstart on window: take it away before the components are loaded (they read it then).
setTouch(false);
const { kit } = await import('./frame.kit.test-utils');

const GOLDENS = goldens as unknown as Record<string, [number, string]>;
const mine = frameCases.filter((c) => !c.touch);
/** Records this file's cases; the touch ones are the other file's. */
const recorder = goldenRecorder(import.meta.url, './__fixtures__/frame-goldens.json', {
  ids: mine.map((c) => c.id),
  shared: fileOrder(frameCases),
  format: LINES,
  recordedWith: RECORDED_WITH,
});

beforeAll(() => installGeocoder(join(dirname(fileURLToPath(import.meta.url)), '../node_modules/@tpg-kit/geodata/data')), 120_000);

describe('the frame on desktop, against the recording', () => {
  it('sees a desktop', () => {
    expect('ontouchstart' in window || navigator.maxTouchPoints > 0).toBe(false);
  });

  it.skipIf(recording())('the golden carries its source and the versions it was recorded with', () => {
    const { source, recordedWith } = goldens as unknown as Provenance;
    expectSource(source);
    expect(recordedWith).toEqual(RECORDED_VERSIONS);
  });

  it.skipIf(recording())('every case has a golden, and every golden a case', () => {
    expect(Object.keys(withoutMeta(GOLDENS)).sort()).toEqual(frameCases.map((c) => c.id).sort());
  });

  for (const c of mine) {
    it(c.id, async () => {
      const got = await playFrame(kit, c);
      if (recorder.record(c.id, [got.lines, got.digest])) return;
      if (got.digest !== GOLDENS[c.id]?.[1]) dump(c.id, got.text);
      expect([got.lines, got.digest]).toEqual(GOLDENS[c.id]);
    });
  }
});
