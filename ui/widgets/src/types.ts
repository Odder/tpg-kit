// The target widgets' own types, which this package owns. Coordinate and TargetMode come from
// @tpg-kit/geo.
import type { Coordinate } from '@tpg-kit/geo';

export interface TargetEntry {
  id: string;
  input: string; // raw input string
  coord: Coordinate | null; // parsed coordinate
  lineEndInput: string; // line end input (used in line mode)
  lineEnd: Coordinate | null;
}

/**
 * Where the current targets came from, when they were imported from a round
 * (the official TPG API or a community leaderboard board). `sig` is the
 * signature of the imported target set — drift from it means the user edited
 * the targets after importing. `follow`: the targets track the game's
 * CURRENT round (it was picked as a game, or its live round was chosen), so a
 * page opening on them moves on to the newest round; stepping to an older
 * round pins it. Absent on older saves: `live` stands in.
 */
export type RoundProvenance =
  | { kind: 'api'; gameId: number; gameName: string; season: number; round: number; live: boolean; follow?: boolean; sig: string }
  | { kind: 'board'; slug: string; title: string; index: number; roundName?: string; live: boolean; follow?: boolean; sig: string };
