/**
 * Fuzzy player search: ranks a player list against a typed name, matching
 * name, username and aliases. Pure and list-based — callers bring the players
 * (tracker, local folder, community CSVs).
 */

import type { User } from './user';
export type { User } from './user';

/**
 * Relevance score for fuzzy search, in two tiers:
 *
 * Containment tier (always < 1, so it always clears the search threshold):
 * the query appears inside the target (partial name typed), or the target is
 * a prefix of the query (clean name + trailing Discord flair). Scores rank
 * prefix matches above mid-string matches and shorter names above longer.
 *
 * Edit tier (≥ typo costs): weighted Damerau-Levenshtein. Hard edits
 * (replace/delete a typed char) cost 1, adjacent swaps 0.6, extra chars in
 * the target 0.3, and unmatched leading/trailing target chars only 0.15 so a
 * typo inside a partial name still aligns like a substring.
 */
export function relevanceScore(query: string, target: string): number {
  if (!query || !target) return Infinity;

  const q = query.toLowerCase();
  const t = target.toLowerCase();

  if (q === t) return 0;

  // Containment tier — asymptotic to 1 so it can never be pushed past the
  // threshold, however long the target name is.
  const idx = t.indexOf(q);
  if (idx !== -1) return 1 - 1 / (1 + 0.1 * (t.length - q.length) + 0.05 * idx);
  // Target is a prefix of the query — the name is clean but the query carries
  // trailing flair (icons, clan tags, etc. after a Discord display name).
  if (q.startsWith(t)) return 1 - 1 / (1 + 0.1 * (q.length - t.length));

  const qLen = q.length;
  const tLen = t.length;

  const DELETION = 1.0; // a typed char has no counterpart in the target
  const REPLACEMENT = 1.0; // a typed char maps to a different target char
  const TRANSPOSITION = 0.6; // adjacent swap — the classic typo
  const INSERTION = 0.3; // the target has an extra char between typed ones
  const SKIP = 0.15; // unmatched leading/trailing target chars (substring-style alignment)

  const dp: number[][] = Array(qLen + 1)
    .fill(null)
    .map(() => Array(tLen + 1).fill(0));

  for (let i = 0; i <= qLen; i++) dp[i][0] = i * DELETION;
  for (let j = 0; j <= tLen; j++) dp[0][j] = j * SKIP;

  for (let i = 1; i <= qLen; i++) {
    for (let j = 1; j <= tLen; j++) {
      if (q[i - 1] === t[j - 1]) {
        dp[i][j] = dp[i - 1][j - 1];
      } else {
        dp[i][j] = Math.min(dp[i - 1][j] + DELETION, dp[i][j - 1] + INSERTION, dp[i - 1][j - 1] + REPLACEMENT);
      }
      if (i > 1 && j > 1 && q[i - 1] === t[j - 2] && q[i - 2] === t[j - 1]) {
        dp[i][j] = Math.min(dp[i][j], dp[i - 2][j - 2] + TRANSPOSITION);
      }
    }
  }

  // Close with a cheap trailing skip: matching mid-name shouldn't pay full
  // insertion price for the target's tail.
  let best = Infinity;
  for (let j = 0; j <= tLen; j++) {
    best = Math.min(best, dp[qLen][j] + (tLen - j) * SKIP);
  }
  return best;
}

/**
 * Threshold under which a `relevanceScore` counts as "realistically related".
 * ≥1 so the sub-1 containment tier always passes; capped so long queries
 * don't degenerate into "anything vaguely similar".
 */
export function relevanceThreshold(query: string): number {
  return Math.max(1, Math.min(3, query.trim().length / 3));
}

export interface ScoredPlayer {
  player: User;
  score: number;
  /** The candidate name (name / username / alias) that produced the best score,
   *  so the UI can show the alias the user actually searched for. */
  matchedName: string;
}

/**
 * Fuzzy search players by name, username, and aliases — with scores, so
 * callers can compare match quality across result sets (e.g. rank source
 * groups in a dropdown).
 *
 * Containment matches (partial names, flair-decorated names) always pass;
 * everything else must stay within the strict edit budget of
 * `relevanceThreshold` — "best N matches" only ever includes results
 * realistically related to the query.
 */
export function fuzzySearchPlayersScored(query: string, players: User[], limit = 6): ScoredPlayer[] {
  if (!query || query.trim().length === 0) {
    return players.slice(0, limit).map((player) => ({ player, score: 0, matchedName: player.name || player.username || '' }));
  }

  const q = query.trim();
  const threshold = relevanceThreshold(q);

  const scored = players.map((player) => {
    // Score name, username and every alias; remember which one matched best so
    // the dropdown can show the exact spelling the user searched for.
    let bestScore = Infinity;
    let matchedName = player.name || player.username || '';
    const consider = (name: string | undefined | null) => {
      if (!name) return;
      const s = relevanceScore(q, name);
      if (s < bestScore) {
        bestScore = s;
        matchedName = name;
      }
    };
    consider(player.name);
    consider(player.username);
    for (const alias of player.aliases ?? []) consider(alias);

    return { player, score: bestScore, matchedName };
  });

  return scored
    .filter((s) => s.score <= threshold)
    .sort((a, b) => a.score - b.score)
    .slice(0, limit);
}

/** `fuzzySearchPlayersScored` without the scores. */
export function fuzzySearchPlayers(query: string, players: User[], limit = 6): User[] {
  return fuzzySearchPlayersScored(query, players, limit).map((s) => s.player);
}

/** Alias kept for existing callers. */
export const fuzzySearchUsers = fuzzySearchPlayers;
