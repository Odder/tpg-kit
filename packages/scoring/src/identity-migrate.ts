/**
 * One-time migration of the Host tool's player identity from bare, mutable
 * name strings to a stable, id-keyed registry.
 *
 * Historically every layer stored a display name (`HostTeam.members`,
 * `SubmissionEntry.player`, `HostLeaderboardRow.players`) and reconstructed
 * identity by lowercasing it. Competitor identity (`competitorKey`) and the
 * persisted pairing keys (`RoundMatch.a/b/winner`, `CompetitionFormat.seeds`,
 * `RoundOutcome.eliminated`) were all built from those names too. This walks
 * the entire persisted state, builds a GLOBAL registry of `HostPlayer`s, and
 * rewrites every reference to point at stable player ids:
 *
 *   HostTeam.members[]        → HostTeam.memberIds[]
 *   SubmissionEntry.player    → + playerId
 *   HostLeaderboardRow.players→ + playerIds
 *   competitor-key strings    → remapped from name-keys to id-keys
 *
 * It is **idempotent**: structures already in the new shape (a team with
 * `memberIds`, an entry with `playerId`, a player with `id`) pass through
 * untouched, detected structurally — so it's safe to run on every load and on
 * mixed old/new data.
 *
 * Matching during migration is exact-after-folding only (homoglyphs, emoji,
 * case — via `normalizeName`), never fuzzy: merging two historical names is
 * irreversible, so we only fold names that render the same. A genuine nickname
 * *change* across rounds stays as two players until the host merges them; going
 * forward, `resolvePlayer` + aliases handle drift at ingest time.
 */

import { normalizeName } from './identity';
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

// ─── Legacy shapes (pre-migration) ───────────────────────────
// Only the fields that changed; everything else is carried through by spread.

interface LegacyTeam {
  id?: string;
  name?: string;
  members?: string[];
  memberIds?: string[];
}
interface LegacyPlayer {
  id?: string;
  name?: string;
  username?: string;
  nickname?: string;
  aliases?: string[];
  discord?: string;
  discordUserId?: string;
}
interface LegacyEntry extends Omit<SubmissionEntry, 'playerId'> {
  playerId?: string;
}
interface LegacyRow extends Omit<HostLeaderboardRow, 'playerIds'> {
  playerIds?: string[];
}

// ─── Registry builder ────────────────────────────────────────

/**
 * Accumulates the global player registry as names are encountered, keyed by
 * normalized name for find-or-create and by id for lookup.
 */
class RegistryBuilder {
  readonly byId = new Map<string, HostPlayer>();
  /** normalized name / username → player id */
  private readonly byNorm = new Map<string, string>();

  /** Seed from an existing (possibly already-migrated) directory. */
  seed(players: readonly LegacyPlayer[]): void {
    for (const p of players) {
      if (!p) continue;
      // Already-migrated player: keep its id and every name it answers to. The
      // Discord handle is the username, so an older `discord` field folds in.
      if (p.id) {
        const player: HostPlayer = {
          id: p.id,
          username: (p.username ?? p.discord)?.trim() || undefined,
          nickname: p.nickname?.trim() || undefined,
          aliases: p.aliases?.length ? [...p.aliases] : undefined,
          // Who they are on Discord. Every import and restore passes the whole registry through here.
          ...(p.discordUserId ? { discordUserId: p.discordUserId } : {}),
        };
        this.byId.set(player.id, player);
        this.index(player);
        continue;
      }
      // Legacy directory row: { name, discord? } — name becomes the nickname and
      // the Discord handle becomes the username.
      const name = p.name?.trim();
      if (!name) continue;
      const id = this.findId(name) ?? uid();
      const existing = this.byId.get(id);
      const player: HostPlayer = existing ?? { id, nickname: name };
      if (p.discord?.trim() && !player.username) player.username = p.discord.trim();
      if (!player.nickname) player.nickname = name;
      this.byId.set(id, player);
      this.index(player, name);
    }
  }

  /** Index every string a player answers to. */
  private index(p: HostPlayer, ...extra: string[]): void {
    const names = [p.nickname, p.username, ...(p.aliases ?? []), ...extra];
    for (const n of names) {
      const key = normalizeName(n ?? '');
      if (key && !this.byNorm.has(key)) this.byNorm.set(key, p.id);
    }
  }

  private findId(name: string): string | undefined {
    const key = normalizeName(name);
    return key ? this.byNorm.get(key) : undefined;
  }

  /** Resolve a display name to a player id, minting a provisional player if new. */
  resolve(name: string): string {
    const trimmed = (name ?? '').trim();
    const existing = this.findId(trimmed);
    if (existing) return existing;
    const id = uid();
    // A name with no Latin-ish content still gets a stable, if unmatchable,
    // player so its submissions/rows are never silently dropped.
    const player: HostPlayer = { id, nickname: trimmed || id };
    this.byId.set(id, player);
    this.index(player, trimmed);
    return id;
  }

  /** Resolve a name to an EXISTING player id only — never mints. */
  resolveExisting(name: string): string | undefined {
    return this.findId(name);
  }

  players(): HostPlayer[] {
    return [...this.byId.values()];
  }
}

/**
 * Remap a legacy competitor-key (lowercased names joined by "|", e.g.
 * "alice|bob") to an id-key. Splits on "|", resolves each name component to an
 * EXISTING player id (the row/team migration already minted them), and rebuilds
 * the key with `competitorKey`'s ordering. An already-migrated id-key round-trips
 * (its parts are ids). A part we can't resolve is kept as-is rather than minting
 * a garbage player — so a stale/orphaned id in a key never spawns a phantom.
 */
function remapKey(key: string, reg: RegistryBuilder): string {
  const ids = key
    .split('|')
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => (reg.byId.has(part) ? part : (reg.resolveExisting(part) ?? part)));
  return [...ids].sort().join('|');
}

// ─── Structural migrators (each idempotent) ──────────────────

function migrateTeam(team: LegacyTeam, reg: RegistryBuilder): HostTeam {
  if (Array.isArray(team.memberIds)) {
    // Already migrated — just normalize the optional name.
    return { id: team.id || uid(), name: team.name || undefined, memberIds: team.memberIds };
  }
  const members = (team.members ?? []).map((m) => (m ?? '').trim()).filter(Boolean);
  const memberIds = members.map((m) => reg.resolve(m));
  // An old auto-name ("A + B") is redundant with the members; drop it so the UI
  // recomputes from current nicknames. Keep only a genuinely custom name.
  const autoName = members.join(' + ');
  const name = team.name && team.name !== autoName ? team.name : undefined;
  return { id: team.id || uid(), name, memberIds };
}

function migrateEntry(entry: LegacyEntry, reg: RegistryBuilder): SubmissionEntry {
  if (typeof entry.playerId === 'string' && entry.playerId) return entry as SubmissionEntry;
  return { ...entry, playerId: reg.resolve(entry.player) };
}

function migrateMessage(msg: ParsedThreadMessage, reg: RegistryBuilder): ParsedThreadMessage {
  const entries = msg.entries.map((e) => migrateEntry(e, reg));
  return { ...msg, entries };
}

function migrateRow(row: LegacyRow, reg: RegistryBuilder): HostLeaderboardRow {
  if (Array.isArray(row.playerIds)) return row as HostLeaderboardRow;
  return { ...row, playerIds: (row.players ?? []).map((p) => reg.resolve(p)) } as HostLeaderboardRow;
}

function migrateMatch(m: RoundMatch, reg: RegistryBuilder): RoundMatch {
  return {
    ...m,
    a: remapKey(m.a, reg),
    b: m.b == null ? m.b : remapKey(m.b, reg),
    winner: m.winner == null ? m.winner : remapKey(m.winner, reg),
  };
}

function migrateOutcome(outcome: RoundOutcome, reg: RegistryBuilder): RoundOutcome {
  return {
    ...outcome,
    rows: outcome.rows.map((r) => migrateRow(r, reg)),
    eliminated: outcome.eliminated.map((k) => remapKey(k, reg)),
    matches: outcome.matches?.map((m) => migrateMatch(m, reg)),
  };
}

function migrateFormat(format: CompetitionFormat | undefined, reg: RegistryBuilder): CompetitionFormat | undefined {
  if (!format?.seeds) return format;
  return { ...format, seeds: format.seeds.map((k) => remapKey(k, reg)) };
}

function migrateSnapshot(snap: RoundSnapshot, reg: RegistryBuilder): RoundSnapshot {
  return {
    ...snap,
    teams: (snap.teams ?? []).map((t) => migrateTeam(t, reg)),
    threadMessages: (snap.threadMessages ?? []).map((m) => migrateMessage(m, reg)),
  };
}

function migrateRound(round: HostRound, reg: RegistryBuilder): HostRound {
  return {
    ...round,
    snapshot: migrateSnapshot(round.snapshot, reg),
    outcome: round.outcome ? migrateOutcome(round.outcome, reg) : undefined,
    // Conditional so a round without hand-picked eliminations keeps its exact
    // shape (an explicit `undefined` would serialize as a null in the YAML).
    ...(round.manualEliminations ? { manualEliminations: round.manualEliminations.map((m) => ({ ...m, key: remapKey(m.key, reg) })) } : {}),
  };
}

function migrateConfig(config: HostConfig, reg: RegistryBuilder): HostConfig {
  let teams = (config.teams ?? []).map((t) => migrateTeam(t, reg));
  const threadMessages = config.threadMessages?.map((m) => migrateMessage(m, reg));
  const rounds = config.rounds?.map((r) => migrateRound(r, reg));
  const format = migrateFormat(config.format, reg);

  // Reconstruct the live roster when it's missing but the competition has rounds
  // (old exports serialized teams only inside round snapshots, and a gauntlet's
  // survivors live in the current round's snapshot). Without this the imported
  // context would show an empty active field and mark everyone eliminated.
  if (teams.length === 0 && rounds && rounds.length > 0) {
    const current = rounds.find((r) => r.id === config.currentRoundId) ?? rounds[rounds.length - 1];
    const snapTeams = current?.snapshot?.teams ?? [];
    if (snapTeams.length > 0) {
      teams = snapTeams.map((t) => ({ id: t.id, name: t.name, memberIds: [...t.memberIds] }));
    }
  }

  // `roster` is no longer stored (derived from teams) — drop the legacy field.
  const { roster: _legacyRoster, ...rest } = config as HostConfig & { roster?: unknown };
  return { ...rest, teams, threadMessages, rounds, format };
}

// ─── Public entry point ──────────────────────────────────────

export interface IdentityMigrationInput {
  players: LegacyPlayer[];
  configs: HostConfig[];
  working: HostConfig;
  teams: LegacyTeam[];
  thread: ParsedThreadMessage[];
}

export interface IdentityMigrationOutput {
  players: HostPlayer[];
  configs: HostConfig[];
  working: HostConfig;
  teams: HostTeam[];
  thread: ParsedThreadMessage[];
}

/**
 * Convert a whole host state from name-based to id-based identity: seed the
 * registry from the existing directory, then rewrite every team/submission/
 * outcome/key reference to stable player ids against that one shared registry.
 *
 * It is a PURE STRUCTURAL converter and it is IDEMPOTENT: anything already
 * id-shaped (a team with `memberIds`, an entry with `playerId`, a row with
 * `playerIds`, an id-key) passes through untouched, and a fully-migrated state
 * comes out byte-for-byte the same. It only ever MINTS a player for a genuinely
 * name-based reference it hasn't seen — it never deletes, merges, or backfills.
 * Repairing a broken/stale registry is a manual Setup action ("Create player
 * list from submissions"), NOT something that happens silently on load.
 */
export function migrateIdentity(input: IdentityMigrationInput): IdentityMigrationOutput {
  const reg = new RegistryBuilder();
  reg.seed(input.players);

  const teams = input.teams.map((t) => migrateTeam(t, reg));
  const thread = input.thread.map((m) => migrateMessage(m, reg));
  const working = migrateConfig(input.working, reg);
  const configs = input.configs.map((c) => migrateConfig(c, reg));

  return { players: reg.players(), configs, working, teams, thread };
}
