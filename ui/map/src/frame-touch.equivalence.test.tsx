// The frame against its goldens, on a touch device: <Map>, ContextMenu and MapTools decide whether
// they're on touch when they're imported, so this file turns touch on and only then loads them. The
// goldens were recorded the same way (see frame.equivalence.test.tsx).
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import goldens from './__fixtures__/frame-goldens.json';
import { frameCases } from './frame.cases.test-utils';
import { playFrame } from './frame.harness.test-utils';
import { installGeocoder } from './geodata.test-utils';
import { dump, fileOrder, LINES, setTouch } from './layers.harness.test-utils';
import { goldenRecorder, RECORDED_WITH } from './equiv.test-utils';

vi.mock('maplibre-gl', async () => await import('./fake-maplibre.test-utils'));

setTouch(true);
const { kit } = await import('./frame.kit.test-utils');

const GOLDENS = goldens as unknown as Record<string, [number, string]>;
const mine = frameCases.filter((c) => c.touch);
/** Records this file's cases; the desktop ones are the other file's. */
const recorder = goldenRecorder(import.meta.url, './__fixtures__/frame-goldens.json', {
  ids: mine.map((c) => c.id),
  shared: fileOrder(frameCases),
  format: LINES,
  recordedWith: RECORDED_WITH,
});

beforeAll(() => installGeocoder(join(dirname(fileURLToPath(import.meta.url)), '../node_modules/@tpg-kit/geodata/data')), 120_000);

describe('the frame on touch, against the recording', () => {
  it('sees a touch device', () => {
    expect('ontouchstart' in window || navigator.maxTouchPoints > 0).toBe(true);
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
