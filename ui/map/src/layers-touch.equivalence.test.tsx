// Each layer against its golden, on a touch device. The layers decide whether they're on
// touch when they're imported (`'ontouchstart' in window || navigator.maxTouchPoints > 0`, at module
// level), so this file turns touch on and only then loads them; vitest gives each test file its own
// modules. The goldens were recorded the same way (see layers.equivalence.test.tsx).
import { describe, expect, it, vi } from 'vitest';
import goldens from './__fixtures__/layers-goldens.json';
import { cases } from './layers.cases.test-utils';
import { dump, fileOrder, LINES, play, setTouch } from './layers.harness.test-utils';
import { goldenRecorder, RECORDED_WITH } from './equiv.test-utils';

vi.mock('maplibre-gl', async () => await import('./fake-maplibre.test-utils'));
vi.mock('@tpg-kit/geo-wasm', async () => (await import('./fake-wasm.test-utils')).newGeoWasm());

setTouch(true);
const { kit } = await import('./layers.kit.test-utils');

const GOLDENS = goldens as unknown as Record<string, [number, string]>;
const mine = cases.filter((c) => c.touch);
/** Records this file's cases; the desktop ones are the other file's. */
const recorder = goldenRecorder(import.meta.url, './__fixtures__/layers-goldens.json', {
  ids: mine.map((c) => c.id),
  shared: fileOrder(cases),
  format: LINES,
  recordedWith: RECORDED_WITH,
});

describe('the layers on touch, against the recording', () => {
  it('the layers see a touch device', () => {
    expect('ontouchstart' in window || navigator.maxTouchPoints > 0).toBe(true);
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
