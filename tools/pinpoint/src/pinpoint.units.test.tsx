// Pinpoint for someone who picked miles: the golden's cases played again with no distance in km or metres
// left on any page, in the maths, or in what's copied; and the depth field, which is typed in miles and
// kept in km.
import { setSettings } from '@tpg-kit/shell/settings';
import { flush } from 'solid-js';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { play } from '../../../tooling/vitest/equiv.test-utils';
import Pinpoint from './Pinpoint';
import { CLOCK, cases } from './pinpoint.cases.test-utils';

vi.mock('maplibre-gl', () => import('./maplibre.test-utils'));
vi.mock('@tpg-kit/map', async (importOriginal) => {
  const map = await importOriginal<typeof import('@tpg-kit/map')>();
  const { makeMapProbe } = await import('./map-probe.test-utils');
  return { ...map, Map: makeMapProbe(map.MapProvider) };
});
vi.mock('@tpg-kit/shell/markdown', () => import('./markdown-probe.test-utils'));
vi.mock('@tpg-kit/shell', async (importOriginal) => ({ ...(await importOriginal<object>()), installedSite: () => ({ name: "Cellery's TPG Tools" }) }));
vi.mock('@tpg-kit/shell/photos', () => ({ photoDecoder: () => undefined }));

beforeAll(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(CLOCK);
  setSettings({ pickedUnit: 'miles' });
  flush();
});
afterAll(() => {
  setSettings({ pickedUnit: undefined });
  flush();
  vi.useRealTimers();
});

/** Each distance in km or metres in a text, with what's just before it (the icons' paths and the photo's own tags aside). */
const metric = (text: string) => [...new Set([...text.replace(/ d="[^"]*"/g, '').matchAll(/.{0,40}\d ?(?:km|m)(?![\w/²])/g)].map((m) => m[0]))];
const all = cases({ Pinpoint });

describe('Pinpoint in miles', () => {
  for (const c of all) {
    it(`has no km or metres: ${c.id}`, async () => {
      const run = await play(c);
      expect(metric(run.frames.map((f) => f.dom).join('\n'))).toEqual([]);
      expect(metric(run.log.filter((l) => l.startsWith('clipboard ')).join('\n'))).toEqual([]);
    });
  }

  it('says how far each landmark is, and how sure it is, in miles and feet, the maths too', async () => {
    const solve = await play(all.find((c) => c.id.startsWith('a solve'))!);
    expect(solve.frames.map((f) => f.dom).join('\n')).toMatch(/"[\d,]+ ft"\n\s*" · heading/);
    const maths = await play(all.find((c) => c.id.startsWith('the maths modal'))!);
    expect(maths.frames.map((f) => f.dom).join('\n')).toMatch(/\$D = [\d.]+ mi\$/);
  });

  it('takes the view depth in miles and keeps it in km', async () => {
    // The case types 12 into the depth field.
    const run = await play(all.find((c) => c.id.startsWith('a photo opened'))!);
    expect(Number(run.storage.tpg_pinpoint_view_depth_km)).toBeCloseTo(19.312, 3);
  });
});
