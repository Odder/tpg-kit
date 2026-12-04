// Request equivalence with the recording for what the client reads beside the community Worker's
// own API: the games, the TPG bot, Challonge and the World Cup's CSV send the same requests (and
// make the same Games cache, storage, wait, warning and session calls) and give the same results
// and errors as recorded; the tournament snapshots and the seasons, which come from the Worker,
// give the same results for the same payload (r2.*); and the requests to the Worker's R2 routes
// are pinned (m5.*). sources.golden.test-utils.ts says how the recording ran. Per group: [cases,
// digest].
import { afterEach, describe, it } from 'vitest';
import {
  BotApiError,
  communityBoardsByServer,
  createApiClient,
  discordPostUrl,
  GamesApiError,
  hasSeasonSheet,
  isLiveRound,
  ongoingRound,
  roundsInSeason,
  runPool,
  SEASON_SHEETS,
  seasonsOf,
} from './index';
import { digest } from './golden.test-utils';
import { clientOptions, runSources, sourcesDigests, type SourcesImpl, sourcesImplFromClient } from './sources.golden.test-utils';
import { digestGoldens } from '../../../tooling/vitest/digests.test-utils';

/**
 * The fixture's tables, a group's prefix saying which: SAME, from the recording (the same requests
 * and results); R2 (r2.), from the recording over a bundle and the client over the Worker (the same
 * results); M5 (m5.), from the client (the Worker's R2 routes, as the client calls them and reads
 * their answers).
 */
const golden = digestGoldens(import.meta.url);
const tableOf = (group: string) => (group.startsWith('r2.') ? 'R2' : group.startsWith('m5.') ? 'M5' : 'SAME');

const pkg: Pick<SourcesImpl, 'pure' | 'errors'> = {
  pure: {
    runPool,
    seasonsOf,
    roundsInSeason,
    isLiveRound,
    ongoingRound,
    communityBoardsByServer,
    hasSeasonSheet,
    SEASON_SHEETS,
    GamesApiError,
    discordPostUrl,
  } as never,
  errors: { GamesApiError, BotApiError },
};

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

describe("the client's other sources against the recording", () => {
  it('sends the same requests and gives the same results, group by group', async () => {
    const digests = await sourcesDigests('new', async (env, rec, auth) => sourcesImplFromClient(createApiClient(clientOptions(env, rec, auth)), env, pkg));
    for (const table of ['SAME', 'R2', 'M5'])
      golden.keys(
        Object.keys(digests).filter((group) => tableOf(group) === table),
        table,
      );
    for (const [group, got] of Object.entries(digests)) golden.check(got, tableOf(group), group);
  });

  it('does the same with no fetch passed in, through the global one at call time', async () => {
    const groups = await runSources('new', async (env, rec, auth) => {
      const { fetch: _, ...options } = clientOptions(env, rec, auth);
      const api = createApiClient(options);
      globalThis.fetch = rec.fetch as typeof fetch;
      return sourcesImplFromClient(api, env, pkg);
    });
    for (const group of [
      'games.fetchGames',
      'games.loadSheetSeason',
      'games.fetchCommunityBoards',
      'bot.session',
      'tournaments.fetchTournament',
      'worldcup.fetchData',
      'm5.tournaments.load',
      'm5.seasons.downloads',
      'm5.worldcup.fetchConfig',
    ]) {
      const lines = groups.get(group)!;
      golden.check([lines.length, digest(lines.join('\n'))], tableOf(group), group);
    }
  });
});
