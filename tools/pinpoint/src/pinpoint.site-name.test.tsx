// Pinpoint's PNG export on a site with another name: the footer burned into the photo ends with the
// installed site's name. On Cellery it reads
// "Estimated camera: … · heading …° true · N landmarks · Cellery's TPG Tools". No equivalence case
// exports a PNG, so this one solves the cases' scene (the saved session), presses PNG and reads the
// footer the page hands @tpg-kit/browser/photos' renderAnnotatedPhoto.
// The maths modal's report ("Copy as text") signs off the same way: "Made with <site> — /analysis/pinpoint".
import { installSite } from '@tpg-kit/shell';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { play } from '../../../tooling/vitest/equiv.test-utils';
import Pinpoint from './Pinpoint';
import { CLOCK, cases } from './pinpoint.cases.test-utils';

const rendered = vi.hoisted(() => ({ footers: [] as (string | undefined)[] }));
vi.mock('maplibre-gl', () => import('./maplibre.test-utils'));
vi.mock('@tpg-kit/map', async (importOriginal) => {
  const map = await importOriginal<typeof import('@tpg-kit/map')>();
  const { makeMapProbe } = await import('./map-probe.test-utils');
  return { ...map, Map: makeMapProbe(map.MapProvider) };
});
vi.mock('@tpg-kit/shell/markdown', () => import('./markdown-probe.test-utils'));
vi.mock('@tpg-kit/browser/photos', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  renderAnnotatedPhoto: async (opts: { footer?: string }) => {
    rendered.footers.push(opts.footer);
    return new Blob(['png']);
  },
  downloadBlob: () => {},
}));

const solve = cases({ Pinpoint }).find((c) => c.id.startsWith('a solve from a saved session'))!;
const maths = cases({ Pinpoint }).find((c) => c.id.startsWith('the maths modal'))!;

beforeAll(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(CLOCK);
  installSite({
    name: 'Example TPG Tools',
    description: 'For the Pinpoint tests.',
    home: '/analysis/pinpoint',
    nav: [],
    tools: [
      {
        id: 'pinpoint',
        title: 'Pinpoint',
        description: 'The home route.',
        status: 'stable',
        routes: [{ path: '/analysis/pinpoint', name: 'pinpoint', component: () => Promise.resolve({ default: () => null }) }],
      },
    ],
    backend: { kind: 'worker', url: 'https://api.example.invalid', discordClientId: 'test-client-id' },
  });
});
afterAll(() => {
  vi.useRealTimers();
});

describe('the PNG export on a site named Example TPG Tools', () => {
  it('signs the footer with that name', async () => {
    const png = {
      name: 'PNG',
      act: async () => {
        const button = [...document.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'PNG');
        if (!button) throw new Error('no PNG button');
        button.click();
        await vi.waitFor(() => expect(rendered.footers).toHaveLength(1), { timeout: 5000 });
      },
    };
    await play({ ...solve, steps: [...solve.steps!.slice(0, 2), png] });
    const [footer] = rendered.footers;
    expect(footer).toMatch(/^Estimated camera: .* · heading .*° true · \d+ landmarks · Example TPG Tools$/);
    expect(footer).not.toContain('Cellery');
  }, 30_000);

  it('signs the maths report with that name', async () => {
    const copied = (await play(maths)).log.filter((l) => l.startsWith('clipboard '));
    expect(copied).toHaveLength(1);
    expect(copied[0].split('\n').at(-1)).toBe('Made with Example TPG Tools — /analysis/pinpoint');
    expect(copied[0]).not.toContain('Cellery');
  }, 30_000);
});
