// A season switched on each tab of the Tournament page. The switch takes the bracket away until the
// other season's is in, so every tab passes through "no bracket" with its pieces mounted: the tab's
// content mustn't throw on the way (an error nobody catches stops Solid for the page), and the page
// must end on the season asked for, with that season's bracket read. The goldens switch seasons on
// the Overview only.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { play } from '../../../tooling/vitest/equiv.test-utils';
import { BRACKETS, button, CLOCK, click, grouped, local, logLocation, pageCase, quiet, S2, S3, tab } from './tournament.cases.test-utils';
import { Tournament } from './Tournament';
import { installTestSite, TRACKER } from './worldcup.site.test-utils';

vi.mock('@tpg-kit/shell/settings', async () => (await import('./tournament.mocks.test-utils')).settingsMock());
vi.mock('@tpg-kit/shell/tracker', async () => (await import('./tournament.mocks.test-utils')).trackerMock());
vi.mock('@tpg-kit/shell/sources', async () => (await import('./tournament.mocks.test-utils')).sourcesMock());
vi.mock('@tpg-kit/shell/auth', async () => (await import('./tournament.mocks.test-utils')).authMock());
vi.mock('@tpg-kit/shell/aliases', async () => (await import('./tournament.mocks.test-utils')).aliasesMock());
vi.mock('@tpg-kit/shell/api', async () => (await import('./tournament.mocks.test-utils')).apiMock());
vi.mock('@tpg-kit/geo-wasm', async (importOriginal) => (await import('./tournament.mocks.test-utils')).geoWasmMock(await importOriginal<object>()));
vi.mock('@tpg-kit/targets', async (importOriginal) => (await import('./tournament.mocks.test-utils')).targetsMock(await importOriginal<object>()));

beforeAll(() => {
  installTestSite([TRACKER]);
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(CLOCK);
});
afterAll(() => {
  vi.useRealTimers();
});

describe('a season switched on each tab', () => {
  const { mock, mockComplete } = BRACKETS;
  for (const label of ['Overview', 'Profile', 'Players', 'Bracket', 'Matches', 'Matchup'])
    it(`${label}: the other season, and back, with nothing thrown`, async () => {
      const errors: string[] = [];
      const spy = vi.spyOn(console, 'error').mockImplementation((...args) => void errors.push(args.map(String).join(' ')));
      try {
        const run = grouped(
          await play(
            pageCase({ Tournament }, `a switch on ${label}`, { ...local(mock, { signedIn: 'member' }), live: { [S3]: mock, [S2]: mockComplete } }, () => [
              tab(label),
              quiet('S2', () => click(button('S2'))),
              logLocation('where S2 is'),
              quiet('S3', () => click(button('S3'))),
              logLocation('where S3 is'),
            ]),
          ),
        );
        const season = (step: string) => /"TPG Tournament — Season \d"/.exec(run.frames.find((f) => f.step === step)?.dom ?? '')?.[0];
        expect(season('S2')).toBe('"TPG Tournament — Season 2"');
        expect(season('S3')).toBe('"TPG Tournament — Season 3"');
        // each switch reads the season switched to (a run that read the season before would ask for none)
        expect(run.log.filter((l) => l.startsWith('loadTournament') || l.startsWith('location'))).toEqual([
          `loadTournament ${S3}`,
          `loadTournament ${S2}`,
          `location /closest/tournament?t=${S2}`,
          `loadTournament ${S3}`,
          `location /closest/tournament?t=${S3}`,
        ]);
        expect(errors).toEqual([]);
      } finally {
        spy.mockRestore();
      }
    });
});
