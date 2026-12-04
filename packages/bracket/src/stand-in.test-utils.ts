// Stand-ins for bundled Challonge snapshots. The real ones are tournaments with real
// players' names, so they aren't in git (D24): the tournament tool reads them at runtime, from
// Challonge or the Worker. These have the real snapshots' shapes and nothing else of theirs:
//
// - season 2's: 86 entrants (seeds 1-86), every match played, rounds of 22, 32, 16, 8, 4, 2 and 1
//   matches (a play-in round, then the round of 64 to the final);
// - season 3's: 81 entrants, nothing played, rounds of 17, 32, 16, 8, 4, 2 and 1.
//
// Names, ids, the draw and the results are generated (golden.test-utils.ts's syntheticTournament):
// player-<letters>, standard seeding, results drawn from a seed.

import { toSnapshot, type TournamentSnapshot } from './challonge';
import { syntheticTournament } from './golden.test-utils';

export const snapshotS2: TournamentSnapshot = toSnapshot(
  syntheticTournament({ n: 86, seed: 902, played: 'all', slug: 'stand-in-s2', name: 'Stand-in (86 entrants, all played)' }),
);

export const snapshotS3: TournamentSnapshot = toSnapshot(
  syntheticTournament({ n: 81, seed: 903, played: 0, slug: 'stand-in-s3', name: 'Stand-in (81 entrants, none played)' }),
);
