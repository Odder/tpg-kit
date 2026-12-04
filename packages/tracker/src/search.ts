// Client-side player search + alias-group resolution over a PlayerIndex.

import { normalizeHandle, stem } from './normalize';
import type { AliasMap, IndexedUser, PlayerIndex } from './types';

export function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  const m = a.length,
    n = b.length;
  if (!m) return n;
  if (!n) return m;
  let prev = Array.from({ length: n + 1 }, (_, i) => i);
  let cur = new Array<number>(n + 1);
  for (let i = 1; i <= m; i++) {
    cur[0] = i;
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
    }
    [prev, cur] = [cur, prev];
  }
  return prev[n];
}

export interface AliasGroup {
  canonical: string;
  members: Set<string>;
}

// Resolve the alias group a handle belongs to. `members` always includes the
// query itself.
export function resolveGroup(aliasMap: AliasMap, handle: string): AliasGroup {
  for (const [canonical, aliases] of Object.entries(aliasMap || {})) {
    if (canonical === handle || aliases.includes(handle)) {
      return { canonical, members: new Set([canonical, ...aliases]) };
    }
  }
  return { canonical: handle, members: new Set([handle]) };
}

export interface Candidate {
  h: string;
  d: string;
  n: number;
  score: number;
  reason: string;
}

// Score one candidate handle against the query. Returns null below threshold.
function scoreCandidate(q: string, qs: string, u: IndexedUser): { score: number; reason: string } | null {
  const h = u.h,
    s = u.stem;
  if (h === q) return null;
  let best = 0,
    reason = '';
  const consider = (sc: number, rs: string) => {
    if (sc > best) {
      best = sc;
      reason = rs;
    }
  };

  if (q.length >= 3 && (h.startsWith(q) || q.startsWith(h))) {
    consider(0.9 - Math.abs(h.length - q.length) * 0.02, 'shared prefix');
  }
  if (qs.length >= 3 && s === qs && h !== q) {
    consider(0.85, 'same stem');
  }
  const short = Math.min(h.length, q.length),
    long = Math.max(h.length, q.length);
  if (short >= 4 && short / long >= 0.34 && (h.includes(q) || q.includes(h))) {
    consider(0.72, 'contains');
  }
  const ml = Math.max(h.length, q.length);
  if (ml > 0) {
    const ratio = 1 - levenshtein(h, q) / ml;
    if (ratio >= 0.7) consider(ratio * 0.82, 'similar spelling');
  }
  return best >= 0.6 ? { score: best, reason } : null;
}

export interface SearchResult {
  query: string;
  exact: IndexedUser | null;
  group: AliasGroup | null;
  candidates: Candidate[];
}

/** Build (or reuse) a handle→user lookup for an index. */
export function byHandleMap(index: PlayerIndex): Map<string, IndexedUser> {
  return new Map(index.users.map((u) => [u.h, u]));
}

export function searchUsers(index: PlayerIndex, byHandle: Map<string, IndexedUser>, rawQuery: string, aliasMap: AliasMap, limit = 30): SearchResult {
  const q = normalizeHandle(rawQuery);
  if (!q) return { query: '', exact: null, group: null, candidates: [] };
  const qs = stem(q);

  const exact = byHandle.get(q) || null;
  const group = resolveGroup(aliasMap, q);

  const candidates: Candidate[] = [];
  for (const u of index.users) {
    if (group.members.has(u.h)) continue; // already part of the person
    const sc = scoreCandidate(q, qs, u);
    if (sc) candidates.push({ h: u.h, d: u.d, n: u.n, ...sc });
  }
  candidates.sort((a, b) => b.score - a.score || b.n - a.n);

  return { query: q, exact, group, candidates: candidates.slice(0, limit) };
}
