// Types for the 2026 TPG World Cup analysis tool.
// Live data source: the organiser's public dashboard and its CSV (the app passes their URLs).

export type WCRound = 'Group' | 'R32' | 'R16' | 'QF' | 'SF' | 'F';

export interface WCMatch {
  date: string;
  round: WCRound;
  /** Full group name ("Group A") for group-stage matches, null for knockouts. */
  group: string | null;
  p1: string;
  p2: string;
  /** Distance to target in km. null = not played yet. */
  s1: number | null;
  s2: number | null;
}

export interface WCPlayer {
  name: string;
  /** Full group name ("Group A"). */
  group: string;
}

export interface WCData {
  matches: WCMatch[];
  players: WCPlayer[];
  /** Sorted group name → member names, in first-seen order. */
  groups: Map<string, string[]>;
  fetchedAt: number;
  playedGroupMatches: number;
  totalGroupMatches: number;
  playedKnockoutMatches: number;
  scheduledKnockoutMatches: number;
}

/** How a WC roster name was resolved against the player data source. */
export interface PlayerMatch {
  wcName: string;
  /** Resolved source id (tracker:/local: prefixed), or null = no data. */
  sourceId: string | null;
  /** Display name of the matched source player. */
  displayName: string | null;
  pointCount: number;
  /** 'alias' = matched through the community alias map, not the string itself. */
  confidence: 'exact' | 'alias' | 'fuzzy' | 'manual' | 'none';
}

export interface PlayerOdds {
  name: string;
  group: string;
  /** Expected group-stage points (0–9). */
  expPoints: number;
  pGroupFirst: number;
  pGroupSecond: number;
  /** Reached the Round of 32 (group win or wildcard). */
  pAdvance: number;
  pR16: number;
  pQF: number;
  pSF: number;
  pFinal: number;
  pChampion: number;
}

/** One possible occupant of a bracket slot and how often they land there. */
export interface SlotCandidate {
  name: string;
  p: number;
}

export interface BracketMatchProjection {
  p1: SlotCandidate[];
  p2: SlotCandidate[];
}

export interface BracketRoundProjection {
  round: WCRound;
  matches: BracketMatchProjection[];
}

export interface SimResults {
  iterations: number;
  seedCount: number;
  players: PlayerOdds[];
  /** Who occupies each knockout slot, R32 → Final, candidates sorted by probability. */
  bracket: BracketRoundProjection[];
  /** Per knockout round, flattened n×n counts: [i*n+j] = times player i faced j. */
  opponents: Uint32Array[];
}

/** Exact win/draw/loss probabilities for one match over the full seed pool. */
export interface MatchupStats {
  win: number;
  draw: number;
  loss: number;
  /** Per-seed outcome: 0 = A wins, 1 = draw, 2 = B wins. */
  perSeed: Uint8Array;
}
