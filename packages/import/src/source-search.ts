// The dataset search behind the omnibox: a typed query against the players, the community
// CSVs and the user's CSV files, each source cut to its best few, the groups ranked by their best
// match. DataSourcePicker and DatasetsPlayers ran this block each, and TargetCard ranks its games
// the same way. The components keep their section titles and build their own rows.

import { fuzzySearchPlayersScored, relevanceScore, relevanceThreshold, type ScoredPlayer } from './player-search';
import type { User } from './user';

/** One item that fits the query, with its best score and the name that scored it. */
export interface RankedHit<T> {
  item: T;
  /** `relevanceScore` of the best name: lower is better, 0 an exact match. */
  score: number;
  /** The first of the item's names with that score. */
  matched: string;
}

/**
 * The items whose best name scores within `relevanceThreshold(query)`, best first (a stable sort,
 * so ties keep the items' order), at most `limit` of them. Each item is scored by every name
 * `names` gives, and a later name only wins with a strictly lower score.
 */
export function rankByRelevance<T>(query: string, items: readonly T[], names: (item: T) => Iterable<string>, limit: number): RankedHit<T>[] {
  const threshold = relevanceThreshold(query);
  return items
    .map((item) => {
      // A hit's score is finite, so `matched` is always one of its names (never this '').
      let best = Infinity;
      let matched = '';
      for (const name of names(item)) {
        const s = relevanceScore(query, name);
        if (s < best) {
          best = s;
          matched = name;
        }
      }
      return { item, score: best, matched };
    })
    .filter((s) => s.score <= threshold)
    .sort((a, b) => a.score - b.score)
    .slice(0, limit);
}

/** What the dataset search looks through. */
export interface DatasetSources<C, F> {
  players: User[];
  community: readonly C[];
  files: readonly F[];
  /**
   * The names a community CSV answers to, its display name when left out. DataSourcePicker
   * passes the owner's username and aliases too (`allNamesFor`), so a CSV is found by any of them.
   */
  communityNames?: (entry: C) => Iterable<string>;
}

/** One source's hits, and its best score (its first hit's). */
export type DatasetSourceGroup<C, F> =
  | { kind: 'players'; best: number; hits: ScoredPlayer[] }
  | { kind: 'community'; best: number; hits: RankedHit<C>[] }
  | { kind: 'files'; best: number; hits: RankedHit<F>[] };

/**
 * The search for a typed query: the best 5 players (`fuzzySearchPlayersScored`), the best 4
 * community CSVs and the best 4 files (`rankByRelevance`), as one group per source that has a
 * hit. The groups are ranked by their best score, a stable sort, so ties keep the order players,
 * community, files.
 *
 * `query` is the trimmed text, and not empty: the callers keep the empty field for browsing (with
 * no query, `fuzzySearchPlayersScored` lists the first players).
 */
export function searchDatasetSources<C extends { display_name: string }, F extends { name: string }>(
  query: string,
  sources: DatasetSources<C, F>,
): DatasetSourceGroup<C, F>[] {
  const groups: DatasetSourceGroup<C, F>[] = [];

  const players = fuzzySearchPlayersScored(query, sources.players, 5);
  if (players.length) {
    groups.push({ kind: 'players', best: players[0].score, hits: players });
  }

  const community = rankByRelevance(query, sources.community, sources.communityNames ?? ((entry) => [entry.display_name]), 4);
  if (community.length) {
    groups.push({ kind: 'community', best: community[0].score, hits: community });
  }

  const files = rankByRelevance(query, sources.files, (file) => [file.name], 4);
  if (files.length) {
    groups.push({ kind: 'files', best: files[0].score, hits: files });
  }

  // Stable sort — ties keep the Players → Community → Files order.
  groups.sort((a, b) => a.best - b.best);
  return groups;
}
