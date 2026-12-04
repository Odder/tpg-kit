// Auto-alias detection: scans all ungrouped handles and clusters likely
// variants of the same person (digit-suffix variants, emoji/region-code
// decorations, and typos) into suggested alias groups for the user to review.
//
// Uses blocking (by stem and by name prefix) + union-find so it stays fast on
// indexes with tens of thousands of handles instead of doing a full O(n²) pass.

import { levenshtein } from './search';
import type { AliasMap, IndexedUser, PlayerIndex } from './types';

export interface AliasSuggestionMember {
  h: string;
  d: string;
  n: number;
}

export interface AliasSuggestion {
  /** Handle picked as the group's primary (most guesses). */
  canonical: string;
  /** All handles in the cluster (incl. canonical), sorted by guess count. */
  members: AliasSuggestionMember[];
  totalPoints: number;
}

// Skip fuzzy pairwise comparison inside prefix blocks larger than this (a very
// generic prefix shared by hundreds of unrelated handles).
const MAX_BLOCK = 300;
// Drop clusters bigger than this — almost always a generic-prefix over-merge.
const MAX_CLUSTER = 20;
const MAX_SUGGESTIONS = 100;

const push = <T>(map: Map<string, T[]>, key: string, value: T) => {
  const arr = map.get(key);
  if (arr) arr.push(value);
  else map.set(key, [value]);
};

/** Is `long` just `short` plus decoration (emoji/symbols) or a short tag? */
function isPrefixVariant(short: string, long: string): boolean {
  if (short.length < 4 || !long.startsWith(short)) return false;
  const tail = long.slice(short.length);
  if (!/[a-z0-9]/i.test(tail)) return true; // pure decoration (emoji/symbols)
  return short.length >= 5 && tail.length <= 2; // short region-code-like tail ("nl", "dk")
}

function similar(a: IndexedUser, b: IndexedUser): boolean {
  const ah = a.h,
    bh = b.h;
  if (ah === bh) return false;
  // Same digit-stripped stem → "player-a", "player-a60481", "player-a72".
  if (a.stem.length >= 4 && a.stem === b.stem) return true;
  const [short, long] = ah.length <= bh.length ? [ah, bh] : [bh, ah];
  if (isPrefixVariant(short, long)) return true;
  // Close spelling (typos): "player-b"/"playor-b", "player-c"/"playerr-c".
  if (short.length >= 4) {
    const ratio = 1 - levenshtein(ah, bh) / long.length;
    if (ratio >= 0.82) return true;
  }
  return false;
}

export function detectAliasGroups(index: PlayerIndex, aliasMap: AliasMap): AliasSuggestion[] {
  // Only consider handles not already part of an alias group.
  const grouped = new Set<string>();
  for (const [canonical, aliases] of Object.entries(aliasMap)) {
    grouped.add(canonical);
    for (const a of aliases) grouped.add(a);
  }
  const users = index.users.filter((u) => !grouped.has(u.h));
  const n = users.length;

  // Union-find.
  const parent = Array.from({ length: n }, (_, i) => i);
  const find = (x: number): number => {
    while (parent[x] !== x) {
      parent[x] = parent[parent[x]];
      x = parent[x];
    }
    return x;
  };
  const union = (a: number, b: number) => {
    const ra = find(a),
      rb = find(b);
    if (ra !== rb) parent[ra] = rb;
  };

  // 1) Union digit-suffix variants by shared stem.
  const byStem = new Map<string, number[]>();
  users.forEach((u, i) => {
    if (u.stem.length >= 4) push(byStem, u.stem, i);
  });
  for (const idxs of byStem.values()) {
    for (let k = 1; k < idxs.length; k++) union(idxs[0], idxs[k]);
  }

  // 2) Fuzzy-union within name-prefix blocks.
  const byPrefix = new Map<string, number[]>();
  users.forEach((u, i) => push(byPrefix, u.h.slice(0, 4), i));
  for (const idxs of byPrefix.values()) {
    if (idxs.length > MAX_BLOCK) continue;
    for (let x = 0; x < idxs.length; x++) {
      for (let y = x + 1; y < idxs.length; y++) {
        if (similar(users[idxs[x]], users[idxs[y]])) union(idxs[x], idxs[y]);
      }
    }
  }

  // Collect clusters.
  const clusters = new Map<number, number[]>();
  for (let i = 0; i < n; i++) {
    const root = find(i);
    const arr = clusters.get(root);
    if (arr) arr.push(i);
    else clusters.set(root, [i]);
  }

  const suggestions: AliasSuggestion[] = [];
  for (const members of clusters.values()) {
    if (members.length < 2 || members.length > MAX_CLUSTER) continue;
    const memberUsers = members.map((i) => users[i]).sort((a, b) => b.n - a.n);
    suggestions.push({
      canonical: memberUsers[0].h,
      members: memberUsers.map((u) => ({ h: u.h, d: u.d, n: u.n })),
      totalPoints: memberUsers.reduce((s, u) => s + u.n, 0),
    });
  }
  suggestions.sort((a, b) => b.totalPoints - a.totalPoints);
  return suggestions.slice(0, MAX_SUGGESTIONS);
}
