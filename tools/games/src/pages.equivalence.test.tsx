// The Games pages and /admin against their golden (D44, D60): every case in pages.cases.test-utils.tsx,
// played on the pages, must record exactly what the golden holds (__fixtures__/pages-goldens.json,
// over the mock's synthetic world): the same <body> after every step, the same requests, map calls and
// logs, the same localStorage at the end.
//
// Set up as when recorded: Date frozen at the mock's clock, the site's modules the world's stand-ins
// (games.mocks.test-utils.ts), the map the probe. The pages run on a test site with the boards' tool,
// so their links into the board resolve; pages.links.test.tsx has the site without it.
//
// Then what the golden can't show by itself (D24): /admin's dev sign-in signs in as the mock cast's
// admin.
import { CAST } from '@tpg-kit/client/mock';
import { setFlagOverride } from '@tpg-kit/shell/flags';
import { describe, expect, it, vi } from 'vitest';
import { fromGoldens, type Goldens, goldenRecorder, play, RECORDED_WITH_ROUTER, RUNS, recording } from '../../../tooling/vitest/equiv.test-utils';
import goldenFile from './__fixtures__/pages-goldens.json';
import { Admin } from './Admin';
import { grouped } from './cases.test-utils';
import { CHANNELS, equivalence, onTheTestSite, portKit } from './equivalence.test-utils';
import { GamePage } from './GamePage';
import { GamesOverview } from './GamesOverview';
import { BOARDS } from './games.site.test-utils';
import { PlayerPage } from './PlayerPage';
import { pageCases } from './pages.cases.test-utils';
import { SeasonPage } from './SeasonPage';

vi.mock('@tpg-kit/shell/api', async () => (await import('./games.mocks.test-utils')).apiMock());
vi.mock('@tpg-kit/shell/auth', async () => (await import('./games.mocks.test-utils')).authMock());
vi.mock('@tpg-kit/shell/aliases', async () => (await import('./games.mocks.test-utils')).aliasesMock());
vi.mock('maplibre-gl', async () => (await import('./games.mocks.test-utils')).maplibreMock());
vi.mock('@tpg-kit/map', async (o) => (await import('./games.mocks.test-utils')).mapMock(await o()));

const goldens = goldenFile as unknown as Goldens;
const all = pageCases(portKit({ GamesOverview, GamePage, SeasonPage, PlayerPage, Admin }));
const DEV_SIGN_IN = "/admin signed out, on the mock: the dev sign-in is the mock cast's admin";

onTheTestSite([BOARDS]);
const recorder = goldenRecorder(import.meta.url, './__fixtures__/pages-goldens.json', {
  ids: all.map((c) => c.id),
  format: RUNS,
  recordedWith: RECORDED_WITH_ROUTER,
});
equivalence(goldens, all, recorder);

describe.skipIf(recording())("/admin's dev sign-in (D24): the mock cast's admin, as the shell's mock sign-in gives it", () => {
  const admin = CAST.admin;
  const want = `mockLogin ${JSON.stringify({ discord_id: admin.id, username: admin.username, global_name: admin.global_name, avatar: admin.avatar })} (the cast's admin)`;
  const asLogged = want.replace(/\d{17,}/g, (m) => m.match(/\d{1,6}/g)!.join(' '));

  it("signs in as the cast's admin, and the admin's queue follows", async () => {
    const run = grouped(await play(all.find((c) => c.id === DEV_SIGN_IN)!, { channels: CHANNELS }));
    expect(run.log).toContain(asLogged);
    expect(run.frames.at(-2)!.dom).toContain('"Pending Cup"');
  });

  it('is what the golden holds: the cast’s admin, a synthetic account', () => {
    expect(fromGoldens(goldens, DEV_SIGN_IN)!.log).toContain(asLogged);
    expect(admin.admin).toBe(true);
  });

  it('shows only on the mock: the Worker has no dev sign-in', () => {
    const worker = fromGoldens(goldens, '/admin signed out, on the Worker: sign in with Discord')!;
    for (const f of worker.frames) expect(f.dom).not.toContain('Continue as Tester (dev)');
    expect(fromGoldens(goldens, DEV_SIGN_IN)!.frames[1].dom).toContain('Continue as Tester (dev)');
  });
});

describe.skipIf(recording())('stored keys: none of the pages’ own', () => {
  it('leaves only what the widgets and the client keep on its behalf', () => {
    const keys = new Set(Object.values(goldens.cases).flatMap((c) => Object.keys(c.storage)));
    // the overview's directory answer (the client's cache) and the player page's folds (Collapsible's)
    expect([...keys].sort()).toEqual(['gp_g1', 'gp_g1_s1', 'tpg_games_directory_cache']);
  });
});

describe.skipIf(recording())('the deep links into the analysis follow the analysisLinks flag', () => {
  it('open the classic pages with the flag off (the default), in every frame', () => {
    const season = fromGoldens(goldens, "game-1 season 2: the official sheet's standings, round 4 live with its pending submissions")!;
    expect(season.frames[1].dom).toMatch(/href="\/closest\/single\?t=/);
    expect(season.frames[1].dom).toMatch(/href="\/closest\/multi\?t=/);
    const player = fromGoldens(goldens, "player-a's page: two seasons of game-1, the sheet's points for season 2")!;
    expect(player.frames[1].dom).toMatch(/href="\/closest\/single\?pn=/);
  });

  it('open /analysis/proximity with the flag on: the shell’s toolLinkOptions() reaches all three', async () => {
    setFlagOverride('analysisLinks', true);
    try {
      const season = grouped(
        await play(all.find((c) => c.id === "game-1 season 2: the official sheet's standings, round 4 live with its pending submissions")!, {
          channels: CHANNELS,
        }),
      );
      expect(season.frames[1].dom).not.toContain('href="/closest/');
      expect(season.frames[1].dom.match(/href="\/analysis\/proximity\?/g)).toHaveLength(2);
      const player = grouped(
        await play(all.find((c) => c.id === "player-a's page: two seasons of game-1, the sheet's points for season 2")!, { channels: CHANNELS }),
      );
      expect(player.frames[1].dom).not.toContain('href="/closest/');
      expect(player.frames[1].dom).toMatch(/href="\/analysis\/proximity\?pn=/);
    } finally {
      setFlagOverride('analysisLinks', null);
    }
  });
});
