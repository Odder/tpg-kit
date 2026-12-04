// The Tournament's two links into the tracker on a site without the tracker tool (D45's amendment):
// link('tracker:settings') is null there, so the words stay and the link goes. The import gate's
// "Tracker settings →" is the text alone (the World Cup's ImportGate); the setup's "Tracker page" is
// an <a> with neither href nor class, which shows as plain text. Everything else is what the golden
// holds (tournament.equivalence.test.tsx plays the same cases with the tracker on the site).
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { fromGoldens, type Goldens, play } from '../../../tooling/vitest/equiv.test-utils';
import { recording } from '../../../tooling/vitest/goldens.test-utils';
import goldenFile from './__fixtures__/tournament-goldens.json';
import { CLOCK, cases, grouped } from './tournament.cases.test-utils';
import { Tournament } from './Tournament';
import { installTestSite } from './worldcup.site.test-utils';

vi.mock('@tpg-kit/shell/settings', async () => (await import('./tournament.mocks.test-utils')).settingsMock());
vi.mock('@tpg-kit/shell/tracker', async () => (await import('./tournament.mocks.test-utils')).trackerMock());
vi.mock('@tpg-kit/shell/sources', async () => (await import('./tournament.mocks.test-utils')).sourcesMock());
vi.mock('@tpg-kit/shell/auth', async () => (await import('./tournament.mocks.test-utils')).authMock());
vi.mock('@tpg-kit/shell/aliases', async () => (await import('./tournament.mocks.test-utils')).aliasesMock());
vi.mock('@tpg-kit/shell/api', async () => (await import('./tournament.mocks.test-utils')).apiMock());
vi.mock('@tpg-kit/geo-wasm', async (importOriginal) => (await import('./tournament.mocks.test-utils')).geoWasmMock(await importOriginal<object>()));
vi.mock('@tpg-kit/targets', async (importOriginal) => (await import('./tournament.mocks.test-utils')).targetsMock(await importOriginal<object>()));

const goldens = goldenFile as unknown as Goldens;
const all = cases({ Tournament });
const GATE = 'the gate: the tracker source with nothing imported; an import fails, then one works';
const NO_DATA = 'no player data: the setup says where to import it';

beforeAll(() => {
  installTestSite([]);
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(CLOCK);
});
afterAll(() => {
  vi.useRealTimers();
});

/** A recorded frame with its tracker links as the page shows them on a site without the tracker. */
function unlinked(dom: string): string {
  const lines = dom.split('\n');
  const out: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^\s*<a class="text-accent-purple hover:underline[^"]*" href="\/tracker\/settings"[^>]*>$/.test(line)) {
      // the router's <A> goes; its one child, the text, moves up a level
      out.push(lines[++i].slice(2));
      continue;
    }
    out.push(line.replace(/<a class="underline" href="\/tracker\/settings">$/, '<a>'));
  }
  return out.join('\n');
}

describe('on a site without the tracker', () => {
  for (const id of [GATE, NO_DATA])
    it.skipIf(recording())(`${id}: the words, no link`, async () => {
      const want = fromGoldens(goldens, id)!;
      const got = grouped(await play(all.find((c) => c.id === id)!));
      expect(got.frames.map((f) => f.step)).toEqual(want.frames.map((f) => f.step));
      let changed = 0;
      got.frames.forEach((f, i) => {
        const old = want.frames[i].dom;
        expect(f.dom).not.toContain('/tracker/settings');
        expect(f.dom).toBe(unlinked(old));
        if (f.dom !== old) changed++;
      });
      expect(changed).toBeGreaterThan(0);
      expect(got.log).toEqual(want.log);
      expect(got.storage).toEqual(want.storage);
    });

  it.skipIf(recording())('the gate shows "Tracker settings →" as text, and the setup "Tracker page" in an <a> without href', () => {
    const gate = fromGoldens(goldens, GATE)!.frames[1].dom;
    expect(gate).toContain('href="/tracker/settings"');
    expect(unlinked(gate)).toMatch(/\n\s+"Want to pick specific servers or games first\? "\n\s+"Tracker settings →"\n/);
    const setup = fromGoldens(goldens, NO_DATA)!.frames.at(-2)!.dom;
    expect(setup).toContain('<a class="underline" href="/tracker/settings">');
    expect(unlinked(setup)).toMatch(/<a>\n\s+"Tracker page"/);
  });
});
