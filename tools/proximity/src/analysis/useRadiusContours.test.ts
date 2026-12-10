// useRadiusContours keeps a radius outline in step with its points and radius, the Worker's answers in
// the test's hands: only the answer to the newest question lands (a late one, for a radius since changed
// or a layer since switched off, is dropped), the last outline stays while the next is worked out, and
// one request at a time is out, the newest waiting behind it.
import type { Coordinate } from '@tpg-kit/geo';
import { createRoot, createSignal, flush } from 'solid-js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { OutlineInfo } from './radius-client';
import { useRadiusContours } from './useRadiusContours';

/** The outlines asked for, in order: each with what it was asked and its answer in the test's hands. */
const asked = vi.hoisted(() => [] as { points: number; radiusKm: number; answer: (o: unknown) => void; fail: (e: Error) => void }[]);
vi.mock('./radius-client', () => ({
  computeRadiusOutline: (points: readonly unknown[], radiusKm: number) =>
    new Promise((answer, fail) => {
      asked.push({ points: points.length, radiusKm, answer, fail });
    }),
}));

const PTS: Coordinate[] = [
  { lat: 46.2, lng: 6.14 },
  { lat: 48.86, lng: 2.35 },
];
const outlineOf = (radiusKm: number) => ({ tileset: `t-${radiusKm}`, radiusKm, sites: PTS.length, vertices: 12 }) as unknown as OutlineInfo;
/** The promises' continuations run, then Solid shows what they wrote. */
const landed = async () => {
  for (let i = 0; i < 4; i++) await Promise.resolve();
  flush();
};

function contours() {
  const [points, setPoints] = createSignal<Coordinate[] | null>(PTS);
  const [radiusKm, setRadiusKm] = createSignal(100);
  let dispose = () => {};
  const made = createRoot((d) => {
    dispose = d;
    return useRadiusContours({ points, radiusKm });
  });
  flush();
  return {
    outline: () => made.outline()?.radiusKm ?? null,
    busy: made.busy,
    setRadius: (km: number) => {
      setRadiusKm(km);
      flush();
    },
    setPoints: (p: Coordinate[] | null) => {
      setPoints(p);
      flush();
    },
    dispose,
  };
}

afterEach(() => {
  asked.length = 0;
});

describe('useRadiusContours', () => {
  it('asks for the outline, is busy until it comes, then holds it', async () => {
    const c = contours();
    expect(asked.map((a) => [a.points, a.radiusKm])).toEqual([[2, 100]]);
    expect([c.outline(), c.busy()]).toEqual([null, true]);
    asked[0].answer(outlineOf(100));
    await landed();
    expect([c.outline(), c.busy()]).toEqual([100, false]);
    c.dispose();
  });

  it('drops a late answer to an old question: the radius changed while its outline was worked out', async () => {
    const c = contours();
    // 250 km is asked for while 100 km is out: it waits its turn, and nothing more is sent
    c.setRadius(250);
    expect(asked).toHaveLength(1);
    asked[0].answer(outlineOf(100));
    await landed();
    // the 100 km outline came too late to be drawn; the 250 km one is out now, and the layer still busy
    expect([c.outline(), c.busy()]).toEqual([null, true]);
    expect(asked.map((a) => a.radiusKm)).toEqual([100, 250]);
    asked[1].answer(outlineOf(250));
    await landed();
    expect([c.outline(), c.busy()]).toEqual([250, false]);
    c.dispose();
  });

  it('draws nothing for a layer switched off while its outline was worked out', async () => {
    const c = contours();
    c.setPoints(null);
    expect([c.outline(), c.busy()]).toEqual([null, false]);
    asked[0].answer(outlineOf(100));
    await landed();
    expect([c.outline(), c.busy()]).toEqual([null, false]);
    expect(asked).toHaveLength(1);
    c.dispose();
  });

  it('keeps the last outline drawn while the next is worked out, and only the newest of the ones asked meanwhile is sent', async () => {
    const c = contours();
    asked[0].answer(outlineOf(100));
    await landed();
    c.setRadius(150);
    expect([c.outline(), c.busy()]).toEqual([100, true]);
    c.setRadius(200);
    c.setRadius(300);
    expect(asked.map((a) => a.radiusKm)).toEqual([100, 150]);
    asked[1].answer(outlineOf(150));
    await landed();
    // 150 km was superseded: not drawn. Of 200 and 300, only 300 is asked for
    expect([c.outline(), c.busy()]).toEqual([100, true]);
    expect(asked.map((a) => a.radiusKm)).toEqual([100, 150, 300]);
    asked[2].answer(outlineOf(300));
    await landed();
    expect([c.outline(), c.busy()]).toEqual([300, false]);
    c.dispose();
  });
});
