// Types for the single-elimination bracket analysis (TPG Tournament).
//
// Shape follows Challonge's model closely — participants carry an official
// seed, matches carry two sides that are either a fixed participant or the
// winner of an earlier match — because that's the only structure a seeded
// knockout actually has. Everything downstream (the forecast, the bracket
// layout, the quadrants) is derived from it rather than stored.

export interface TParticipant {
  /** Challonge participant id — stable within a tournament. */
  id: number;
  /** 1-based official seed. Seed 1 is the top seed. */
  seed: number;
  name: string;
}

/** Where one side of a match comes from. */
export type TSide =
  | { kind: 'player'; participantId: number }
  | { kind: 'winner'; matchId: number }
  /** A slot nobody can ever occupy (an unfilled bracket position). */
  | { kind: 'empty' };

export interface TMatch {
  /** Challonge numeric identifier — what prereq references point at. */
  id: number;
  /** Display label ("A", "AB", "CA"). */
  label: string;
  /** 1-based round number, as Challonge counts them. */
  round: number;
  sides: [TSide, TSide];
  /** Participant id of the winner once the match is decided. */
  winnerId: number | null;
  /** Games won per side (best-of-1 in practice, so 1–0 or 0–1). */
  scores: [number, number] | null;
  state: 'pending' | 'open' | 'complete';
}

export interface TournamentData {
  /** Challonge slug — also the identity used for caching and the URL. */
  slug: string;
  /** Human name we show ("TPG Tournament — Season 3"). */
  name: string;
  /** Which season this is, when we know. */
  season: number | null;
  /** Challonge's own lifecycle state. */
  state: string;
  /** 0–100, straight from Challonge. */
  progress: number;
  participants: TParticipant[];
  matches: TMatch[];
  /** Round number → Challonge's own title ("Semifinals"). */
  roundTitles: Map<number, string>;
  fetchedAt: number;
  /** True when this came from the bundled snapshot rather than live. */
  fromSnapshot?: boolean;
}

/** How a roster name was resolved against the player data source. */
export interface RosterMatch {
  name: string;
  /** Resolved source id (tracker:/local: prefixed), or null = no data. */
  sourceId: string | null;
  displayName: string | null;
  pointCount: number;
  /** 'alias' = found through the community alias map, not by string similarity. */
  confidence: 'exact' | 'alias' | 'fuzzy' | 'manual' | 'none';
}
