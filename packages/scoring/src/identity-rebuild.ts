/**
 * Rebuild a context's player identity from its submissions — the hand-operated
 * fix for duplicate players left behind by the name→id identity migration.
 *
 * The migration was idempotent and NEVER merged (merging is irreversible), so a
 * person whose submissions were tagged with different ids across rounds (the
 * dangling-playerId era, or a per-round mint) ended up as several registry rows
 * with the SAME name — splitting their score across phantom competitors.
 * `importPlayersFromSubmissions` can't fix that: it trusts each entry's stored
 * `playerId`, so it re-adds the duplicates.
 *
 * This does the opposite. It discards the id wiring and re-derives identity from
 * the NAMES on every submission and frozen result:
 *
 *   1. Collapse the registry to one canonical player per folded name
 *      (`normalizeName`), unioning usernames/aliases — same-name duplicates
 *      merge, and a caller-supplied alias group (e.g. two different display
 *      names that are one person) merges too.
 *   2. Re-resolve every submission/outcome reference by its observed name
 *      against that canonical registry (exact fold, then fuzzy for typo drift),
 *      minting a canonical only for a genuinely new name.
 *   3. Remap every id reference in the context — submission entries, round
 *      snapshots, outcome rows, teams, and the competitor-key strings in
 *      matches / eliminated / seeds — onto the canonical ids.
 *
 * Frozen round SCORES are untouched (only their identity keys change), so
 * cumulative standings recombine correctly the moment the keys unify. Pure —
 * the store applies the returned config + registry.
 */

import { normalizeName, bestMatch, competitorKey, type MatchCandidate } from './identity';
import { uid } from '@tpg-kit/base';
import type {
  HostConfig,
  HostPlayer,
  HostTeam,
  HostRound,
  RoundSnapshot,
  RoundOutcome,
  RoundMatch,
  CompetitionFormat,
  HostLeaderboardRow,
  ParsedThreadMessage,
  SubmissionEntry,
} from './types';

export interface RebuildOptions {
  /**
   * Groups of display names that are the SAME person, merged into one player
   * (first name wins, the rest become aliases). Fold-insensitive; a name that
   * matches no submitter is ignored. This is how genuinely-different names
   * ("Harbor Atlas" once posted as "Meadow Compass") get linked —
   * exact-fold canonicalization alone would keep them apart.
   */
  aliasGroups?: string[][];
}

export interface RebuildStats {
  playersBefore: number;
  playersAfter: number;
  /** Registry rows collapsed away by the rebuild. */
  merged: number;
  /** Submission entries whose playerId changed (re-linked to a canonical). */
  entriesRelinked: number;
}

export interface RebuildResult {
  players: HostPlayer[];
  config: HostConfig;
  stats: RebuildStats;
}

/** A canonical player under construction, plus every folded name it answers to. */
interface Canonical {
  player: HostPlayer;
  norms: Set<string>;
}

const clean = (s: string | undefined): string => (s ?? '').trim().replace(/^@/, '');

class CanonicalRegistry {
  private readonly canon: Canonical[] = [];
  private readonly byNorm = new Map<string, Canonical>();

  /** Find the canonical a folded name maps to (exact fold, then fuzzy). */
  private find(norm: string): Canonical | undefined {
    if (!norm) return undefined;
    const exact = this.byNorm.get(norm);
    if (exact) return exact;
    // Fuzzy: every alias is its own candidate so a typo attaches to the player.
    const expanded: MatchCandidate[] = [];
    this.canon.forEach((c, i) => c.norms.forEach((n) => expanded.push({ id: String(i), norm: n })));
    const m = bestMatch(norm, expanded);
    return m ? this.canon[Number(m.id)] : undefined;
  }

  private indexNames(c: Canonical): void {
    for (const raw of [c.player.nickname, c.player.username, ...(c.player.aliases ?? [])]) {
      const n = normalizeName(clean(raw));
      if (!n) continue;
      c.norms.add(n);
      if (!this.byNorm.has(n)) this.byNorm.set(n, c);
    }
  }

  /** Fold one raw display name into a canonical, creating one if new. */
  private absorbName(name: string, preferId?: string): Canonical {
    const display = clean(name);
    const norm = normalizeName(display);
    if (!norm) {
      // No comparable content — a stable-but-unmatchable player of its own.
      const c: Canonical = { player: { id: preferId ?? uid(), nickname: display || (preferId ?? uid()) }, norms: new Set() };
      this.canon.push(c);
      return c;
    }
    const existing = this.find(norm);
    if (existing) {
      if (!existing.player.nickname && display) existing.player.nickname = display;
      existing.norms.add(norm);
      if (!this.byNorm.has(norm)) this.byNorm.set(norm, existing);
      return existing;
    }
    const c: Canonical = { player: { id: preferId ?? uid(), nickname: display || undefined }, norms: new Set() };
    this.canon.push(c);
    this.indexNames(c);
    if (norm) {
      c.norms.add(norm);
      if (!this.byNorm.has(norm)) this.byNorm.set(norm, c);
    }
    return c;
  }

  /** Force a set of names to share ONE canonical (first wins; rest → aliases). */
  seedAliasGroup(names: string[]): void {
    const cleaned = names.map(clean).filter(Boolean);
    if (cleaned.length < 2) return;
    const primary = this.absorbName(cleaned[0]);
    for (const other of cleaned.slice(1)) {
      const c = this.absorbName(other);
      if (c !== primary) this.mergeInto(primary, c);
    }
    // Record the alternates as aliases so later name lookups resolve here.
    const aliases = new Set(primary.player.aliases ?? []);
    for (const other of cleaned.slice(1)) if (normalizeName(other) !== normalizeName(primary.player.nickname ?? '')) aliases.add(other);
    primary.player.aliases = aliases.size ? [...aliases] : undefined;
    this.indexNames(primary);
  }

  /** Merge canonical `from` into `into`: union names, adopt a username, drop `from`. */
  private mergeInto(into: Canonical, from: Canonical): void {
    if (!into.player.username && from.player.username) into.player.username = from.player.username;
    const aliases = new Set(into.player.aliases ?? []);
    for (const raw of [from.player.nickname, ...(from.player.aliases ?? [])]) {
      const r = clean(raw);
      if (r && normalizeName(r) !== normalizeName(into.player.nickname ?? '')) aliases.add(r);
    }
    into.player.aliases = aliases.size ? [...aliases] : undefined;
    from.norms.forEach((n) => into.norms.add(n));
    const idx = this.canon.indexOf(from);
    if (idx >= 0) this.canon.splice(idx, 1);
    // Re-point any byNorm entries that pointed at `from`.
    for (const [n, c] of this.byNorm) if (c === from) this.byNorm.set(n, into);
    this.indexNames(into);
  }

  /** Seed from an existing registry row, merging by folded name. Returns the
   *  canonical id the old row now maps to. */
  seedPlayer(p: HostPlayer): string {
    const forms = [p.nickname, p.username, ...(p.aliases ?? [])].map(clean).filter(Boolean);
    const norms = forms.map(normalizeName).filter(Boolean);
    let target: Canonical | undefined;
    for (const n of norms) {
      target = this.find(n);
      if (target) break;
    }
    if (!target) {
      target = { player: { id: p.id, username: clean(p.username) || undefined, nickname: clean(p.nickname) || undefined }, norms: new Set() };
      this.canon.push(target);
    } else {
      if (!target.player.username && clean(p.username)) target.player.username = clean(p.username);
      if (!target.player.nickname && clean(p.nickname)) target.player.nickname = clean(p.nickname);
    }
    const aliases = new Set(target.player.aliases ?? []);
    for (const a of p.aliases ?? []) {
      const c = clean(a);
      if (c) aliases.add(c);
    }
    // Keep the primary nickname out of its own alias list.
    for (const a of [...aliases]) if (normalizeName(a) === normalizeName(target.player.nickname ?? '')) aliases.delete(a);
    target.player.aliases = aliases.size ? [...aliases] : undefined;
    this.indexNames(target);
    return target.player.id;
  }

  /** Resolve an observed submission name to a canonical id, minting if new. */
  resolveName(name: string): string {
    return this.absorbName(name).player.id;
  }

  players(): HostPlayer[] {
    return this.canon.map((c) => c.player).filter((p) => p.id && ((p.nickname ?? '').trim() || (p.username ?? '').trim()));
  }
}

// ─── Reference remapping ─────────────────────────────────────

interface Remapper {
  reg: CanonicalRegistry;
  /** old registry id → canonical id (for id-only references: teams, keys). */
  oldToNew: Map<string, string>;
  relinked: number;
}

/** Map an id-only reference through the old→new table (unknown → kept as-is). */
function mapId(rm: Remapper, id: string): string {
  return rm.oldToNew.get(id) ?? id;
}

/** A submission entry is re-linked BY NAME (names are the source of truth here),
 *  falling back to the id map when the entry carries no usable name. */
function remapEntry(rm: Remapper, e: SubmissionEntry): SubmissionEntry {
  const byName = clean(e.player) ? rm.reg.resolveName(e.player) : '';
  const next = byName || mapId(rm, e.playerId);
  if (next && next !== e.playerId) rm.relinked++;
  return next === e.playerId ? e : { ...e, playerId: next };
}

function remapMessage(rm: Remapper, m: ParsedThreadMessage): ParsedThreadMessage {
  return { ...m, entries: m.entries.map((e) => remapEntry(rm, e)) };
}

function remapRow(rm: Remapper, row: HostLeaderboardRow): HostLeaderboardRow {
  const ids = (row.playerIds ?? []).map((old, i) => {
    const name = row.players?.[i];
    return name && clean(name) ? rm.reg.resolveName(name) : mapId(rm, old);
  });
  return { ...row, playerIds: ids };
}

/** Remap a competitor key (ids joined by "|") through the id map, re-sorted. */
function remapKey(rm: Remapper, key: string): string {
  return competitorKey(
    key
      .split('|')
      .map((part) => mapId(rm, part.trim()))
      .filter(Boolean),
  );
}

function remapTeam(rm: Remapper, t: HostTeam): HostTeam {
  return { ...t, memberIds: [...new Set(t.memberIds.map((id) => mapId(rm, id)).filter(Boolean))] };
}

function remapMatch(rm: Remapper, m: RoundMatch): RoundMatch {
  return {
    ...m,
    a: remapKey(rm, m.a),
    b: m.b == null ? m.b : remapKey(rm, m.b),
    winner: m.winner == null ? m.winner : remapKey(rm, m.winner),
  };
}

function remapOutcome(rm: Remapper, o: RoundOutcome): RoundOutcome {
  return {
    ...o,
    rows: o.rows.map((r) => remapRow(rm, r)),
    eliminated: o.eliminated.map((k) => remapKey(rm, k)),
    matches: o.matches?.map((m) => remapMatch(rm, m)),
  };
}

function remapFormat(rm: Remapper, f: CompetitionFormat | undefined): CompetitionFormat | undefined {
  if (!f?.seeds) return f;
  return { ...f, seeds: f.seeds.map((k) => remapKey(rm, k)) };
}

function remapSnapshot(rm: Remapper, s: RoundSnapshot): RoundSnapshot {
  return {
    ...s,
    teams: (s.teams ?? []).map((t) => remapTeam(rm, t)),
    threadMessages: (s.threadMessages ?? []).map((m) => remapMessage(rm, m)),
  };
}

function remapRound(rm: Remapper, r: HostRound): HostRound {
  return {
    ...r,
    snapshot: remapSnapshot(rm, r.snapshot),
    outcome: r.outcome ? remapOutcome(rm, r.outcome) : undefined,
    // Conditional so a round without hand-picked eliminations keeps its exact
    // shape (an explicit `undefined` would serialize as a null in the YAML).
    ...(r.manualEliminations ? { manualEliminations: r.manualEliminations.map((m) => ({ ...m, key: remapKey(rm, m.key) })) } : {}),
  };
}

/** Drop teams that became duplicates once their members collapsed to canonicals. */
function dedupeTeams(teams: HostTeam[]): HostTeam[] {
  const seen = new Set<string>();
  const out: HostTeam[] = [];
  for (const t of teams) {
    const members = [...new Set(t.memberIds.filter(Boolean))];
    if (members.length === 0) continue;
    const key = competitorKey(members);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ ...t, memberIds: members });
  }
  return out;
}

/**
 * Rebuild identity for one context. Returns the deduped registry and a config
 * whose every player reference points at a canonical id.
 */
export function rebuildIdentity(config: HostConfig, players: readonly HostPlayer[], opts: RebuildOptions = {}): RebuildResult {
  const reg = new CanonicalRegistry();

  // 1. Force-merge the caller's known aliases first, so their names resolve
  //    together before anything else streams in.
  for (const group of opts.aliasGroups ?? []) reg.seedAliasGroup(group);

  // 2. Collapse the existing registry by folded name (same-name dups merge).
  const oldToNew = new Map<string, string>();
  for (const p of players) if (p?.id) oldToNew.set(p.id, reg.seedPlayer(p));

  const rm: Remapper = { reg, oldToNew, relinked: 0 };

  // 3. Pre-seed canonicals from EVERY observed name so a submitter with no
  //    registry row (or a dangling id) still becomes one player, and so the
  //    id map covers ids that only appear on submissions.
  const observe = (name: string, oldId?: string) => {
    if (!clean(name)) return;
    const id = reg.resolveName(name);
    if (oldId && !oldToNew.has(oldId)) oldToNew.set(oldId, id);
  };
  for (const m of config.threadMessages ?? []) for (const e of m.entries) observe(e.player, e.playerId);
  for (const r of config.rounds ?? []) {
    for (const m of r.snapshot?.threadMessages ?? []) for (const e of m.entries) observe(e.player, e.playerId);
    for (const row of r.outcome?.rows ?? []) (row.players ?? []).forEach((n, i) => observe(n, row.playerIds?.[i]));
  }

  // 4. Remap the whole context onto canonical ids.
  const rebuilt: HostConfig = {
    ...config,
    threadMessages: (config.threadMessages ?? []).map((m) => remapMessage(rm, m)),
    teams: dedupeTeams((config.teams ?? []).map((t) => remapTeam(rm, t))),
    rounds: config.rounds?.map((r) => remapRound(rm, r)),
    format: remapFormat(rm, config.format),
  };

  const canonPlayers = reg.players();
  return {
    players: canonPlayers,
    config: rebuilt,
    stats: {
      playersBefore: players.length,
      playersAfter: canonPlayers.length,
      merged: Math.max(0, players.length - canonPlayers.length),
      entriesRelinked: rm.relinked,
    },
  };
}
