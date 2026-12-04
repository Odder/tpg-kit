// The bracket as a tree.
//
// Challonge hands us a flat list of matches wired together by prereq ids. A
// knockout bracket is a binary tree, so we rebuild it as one: the final is the
// root, each side is either a fixed player (a leaf) or the winner of an earlier
// match (a subtree). Everything the page needs about *structure* — vertical
// order, round names, quadrants, who can meet whom and when — falls out of the
// tree, so nothing has to be hand-maintained per season.
//
// Byes are not special-cased anywhere: a top seed who skips the prelims is
// simply a leaf that hangs one level higher than the rest.

import type { TMatch, TParticipant, TournamentData } from './types';

export interface BracketNode {
  match: TMatch;
  /** Feeding node per side, or null when that side is a fixed player / empty. */
  children: [BracketNode | null, BracketNode | null];
  /** Vertical position within its own round, 0-based, top to bottom. */
  order: number;
}

export interface RoundInfo {
  /** Challonge's round number. */
  round: number;
  /** What we call it ("Round of 64", "Quarterfinals", "Preliminary"). */
  label: string;
  /** Compact form for tight spots ("R64", "QF", "Prelim"). */
  shortLabel: string;
  matches: TMatch[];
  /** How many players can appear in this round. */
  entrants: number;
}

export interface Quadrant {
  /** The match every player in this section is trying to reach and win. */
  rootMatchId: number;
  /** Named after its highest official seed: "player-a's quarter". */
  name: string;
  /** Top seed in the section. */
  topSeed: TParticipant | null;
  /** Matches of this section, grouped by round, each in vertical order. */
  rounds: { round: number; matches: TMatch[] }[];
  /** Every participant who starts in this section. */
  participants: TParticipant[];
}

export interface Bracket {
  root: BracketNode;
  nodeById: Map<number, BracketNode>;
  matchById: Map<number, TMatch>;
  participantById: Map<number, TParticipant>;
  /** Index into `data.participants`, for the flat arrays the forecast uses. */
  indexById: Map<number, number>;
  participants: TParticipant[];
  rounds: RoundInfo[];
  /** Last round number — the final. */
  finalRound: number;
  /** Participant id → the match they enter the tournament in. */
  entryMatchOf: Map<number, number>;
  /** Participant id → their whole possible route, entry match → final. */
  pathOf: Map<number, number[]>;
  /** Match id → the match its winner goes on to. Absent for the final. */
  parentOf: Map<number, number>;
  /**
   * The four sections of the draw (the subtrees that feed the semifinals).
   * Empty when the bracket is too small to have them.
   */
  quadrants: Quadrant[];
  /** Matches above the quadrants — the semifinals and the final. */
  finalStageMatches: TMatch[];
}

/** Canonical round names, counting back from the final. */
const ROUND_NAMES = ['Final', 'Semifinals', 'Quarterfinals'];
const SHORT_NAMES = ['F', 'SF', 'QF'];

function roundLabels(fromEnd: number, matchCount: number): { label: string; shortLabel: string } {
  // Expected match count if this were a full power-of-two round.
  const expected = 1 << fromEnd;
  if (matchCount < expected) {
    // Fewer matches than slots means most of the field is sitting this one
    // out — it's a play-in round, not a "round of N".
    return { label: 'Preliminary', shortLabel: 'Prelim' };
  }
  if (fromEnd < ROUND_NAMES.length) {
    return { label: ROUND_NAMES[fromEnd], shortLabel: SHORT_NAMES[fromEnd] };
  }
  const players = expected * 2;
  return { label: `Round of ${players}`, shortLabel: `R${players}` };
}

/** Build the tree. Throws if the bracket isn't a single-rooted knockout. */
export function buildBracket(data: TournamentData): Bracket {
  const matchById = new Map<number, TMatch>();
  for (const m of data.matches) matchById.set(m.id, m);

  // The root is the one match nobody feeds into.
  const fedInto = new Set<number>();
  for (const m of data.matches) {
    for (const side of m.sides) {
      if (side.kind === 'winner') fedInto.add(side.matchId);
    }
  }
  const roots = data.matches.filter((m) => !fedInto.has(m.id));
  if (roots.length !== 1) {
    throw new Error(`Expected one final, found ${roots.length} — this doesn't look like a single-elimination bracket.`);
  }

  // Depth-first, side 0 before side 1: everything under the top side of a
  // match sits above everything under the bottom side, at every round. So a
  // running per-round counter *is* the vertical order.
  const nodeById = new Map<number, BracketNode>();
  const orderCounters = new Map<number, number>();
  const build = (match: TMatch): BracketNode => {
    const order = orderCounters.get(match.round) ?? 0;
    orderCounters.set(match.round, order + 1);
    const node: BracketNode = { match, children: [null, null], order };
    nodeById.set(match.id, node);
    match.sides.forEach((side, i) => {
      if (side.kind !== 'winner') return;
      const feeder = matchById.get(side.matchId);
      if (feeder) node.children[i as 0 | 1] = build(feeder);
    });
    return node;
  };
  const root = build(roots[0]);

  // Rounds, ordered and named.
  const byRound = new Map<number, TMatch[]>();
  for (const node of nodeById.values()) {
    const list = byRound.get(node.match.round) ?? [];
    list.push(node.match);
    byRound.set(node.match.round, list);
  }
  const roundNumbers = [...byRound.keys()].sort((a, b) => a - b);
  const finalRound = roundNumbers[roundNumbers.length - 1];
  const rounds: RoundInfo[] = roundNumbers.map((round) => {
    const matches = byRound
      .get(round)!
      .slice()
      .sort((a, b) => nodeById.get(a.id)!.order - nodeById.get(b.id)!.order);
    const { label, shortLabel } = roundLabels(finalRound - round, matches.length);
    const entrants = matches.reduce((acc, m) => acc + m.sides.filter((s) => s.kind !== 'empty').length, 0);
    return { round, label, shortLabel, matches, entrants };
  });

  const participantById = new Map<number, TParticipant>();
  const indexById = new Map<number, number>();
  data.participants.forEach((p, i) => {
    participantById.set(p.id, p);
    indexById.set(p.id, i);
  });

  // Where each player enters, and the full route from there to the final.
  const entryMatchOf = new Map<number, number>();
  const parentOf = new Map<number, number>();
  for (const node of nodeById.values()) {
    for (const side of node.match.sides) {
      if (side.kind === 'player') entryMatchOf.set(side.participantId, node.match.id);
      if (side.kind === 'winner') parentOf.set(side.matchId, node.match.id);
    }
  }
  const pathOf = new Map<number, number[]>();
  for (const [pid, entry] of entryMatchOf) {
    const path: number[] = [];
    let cursor: number | undefined = entry;
    while (cursor !== undefined) {
      path.push(cursor);
      cursor = parentOf.get(cursor);
    }
    pathOf.set(pid, path);
  }

  // Sections of the draw: the subtrees that feed the semifinals.
  const quadrantRound = finalRound - 2;
  const quadrantMatches = byRound.get(quadrantRound) ?? [];
  const quadrants: Quadrant[] =
    quadrantMatches.length === 4
      ? quadrantMatches
          .slice()
          .sort((a, b) => nodeById.get(a.id)!.order - nodeById.get(b.id)!.order)
          .map((m) => buildQuadrant(nodeById.get(m.id)!, participantById))
      : [];

  // Everything above the quadrants: the semifinals and the final.
  const finalStageMatches = quadrants.length === 0 ? [] : rounds.filter((r) => r.round > quadrantRound).flatMap((r) => r.matches);

  return {
    root,
    nodeById,
    matchById,
    participantById,
    indexById,
    participants: data.participants,
    rounds,
    finalRound,
    entryMatchOf,
    pathOf,
    parentOf,
    quadrants,
    finalStageMatches,
  };
}

function buildQuadrant(root: BracketNode, participantById: Map<number, TParticipant>): Quadrant {
  const byRound = new Map<number, TMatch[]>();
  const participants: TParticipant[] = [];
  const walk = (node: BracketNode) => {
    const list = byRound.get(node.match.round) ?? [];
    list.push(node.match);
    byRound.set(node.match.round, list);
    node.match.sides.forEach((side, i) => {
      if (side.kind === 'player') {
        const p = participantById.get(side.participantId);
        if (p) participants.push(p);
      }
      const child = node.children[i as 0 | 1];
      if (child) walk(child);
    });
  };
  walk(root);

  const topSeed = participants.reduce<TParticipant | null>((best, p) => (best === null || p.seed < best.seed ? p : best), null);
  return {
    rootMatchId: root.match.id,
    name: topSeed ? `${topSeed.name}'s quarter` : 'Quarter',
    topSeed,
    rounds: [...byRound.keys()].sort((a, b) => a - b).map((round) => ({ round, matches: byRound.get(round)! })),
    participants: participants.sort((a, b) => a.seed - b.seed),
  };
}

/**
 * The match where two players' routes first cross — the only place in the
 * bracket they can ever meet, and the round it would happen in.
 */
export function meetingMatch(bracket: Bracket, a: number, b: number): TMatch | null {
  const pathA = bracket.pathOf.get(a);
  const pathB = bracket.pathOf.get(b);
  if (!pathA || !pathB) return null;
  const inB = new Set(pathB);
  const shared = pathA.find((id) => inB.has(id));
  return shared !== undefined ? (bracket.matchById.get(shared) ?? null) : null;
}

/** Round lookup by number, for labels. */
export function roundOf(bracket: Bracket, round: number): RoundInfo | undefined {
  return bracket.rounds.find((r) => r.round === round);
}

/**
 * Which side of a match a player would come in on. Structural, not
 * probabilistic — it still answers correctly for a player who was knocked out
 * three rounds ago, which is what the "what would have been" views need.
 */
export function sideInMatch(bracket: Bracket, participantId: number, matchId: number): 0 | 1 | null {
  const node = bracket.nodeById.get(matchId);
  if (!node) return null;
  for (const i of [0, 1] as const) {
    const side = node.match.sides[i];
    if (side.kind === 'player' && side.participantId === participantId) return i;
    const child = node.children[i];
    if (child && (bracket.pathOf.get(participantId) ?? []).includes(child.match.id)) return i;
  }
  return null;
}
