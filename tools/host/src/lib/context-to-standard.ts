// Export a host competition to the external TPG Game-State Standard
// (https://tpg-std.odder.dev). The standard models STRUCTURE — targets,
// participants, submissions — and is deliberately silent on scoring; we map the
// host's locked rounds (plus the live round, when folded in) into one subseason.
//
// Spec notes baked in here (tpgVersion 0.2.0):
//  - The root holds title/mode/season + a `subSeasons[]` array; each subseason
//    carries its own `participants` and `rounds` (the roster moved off the root).
//  - Coordinates are `{ lat, lon }` (NOT lng); timestamps are UTC ISO-8601.
//  - Validators are strict: unknown keys outside `ext` are errors, so every
//    optional field is OMITTED (never emitted as null) unless the spec allows null.

import { parseCoordinate } from '@tpg-kit/geo';
import { competitorKey, type NameOf } from '@tpg-kit/scoring';
import { formatCompetitors } from '@tpg-kit/scoring';
import { toYaml } from '@tpg-kit/scoring';
import type { Coordinate } from '@tpg-kit/geo';
import type { CompetitionFormat, HostLeaderboardRow, HostRound, HostTeam, RoundSnapshot, TeamMode } from '@tpg-kit/scoring';

export const TPG_STD_VERSION = '0.2.0';

export interface StdCoord {
  lat: number;
  lon: number;
}
export type StdTarget =
  | { type: 'point'; at: StdCoord; ext?: Record<string, unknown> }
  | { type: 'line'; path: StdCoord[] }
  | { type: 'area'; area: StdCoord[] };
export interface StdPhoto {
  at: StdCoord;
  url?: string;
  by?: string;
}
export interface StdSubmission {
  by: string;
  photos: StdPhoto[];
  aggregate?: string;
  score?: number;
  rank?: number;
  ext?: Record<string, unknown>;
}
export interface StdRound {
  id: string;
  title: string;
  endsAt?: string | null;
  targets: StdTarget[];
  submissions: StdSubmission[];
}
export interface StdParticipant {
  id: string;
  name: string;
  members?: string[];
}
export interface StdSubSeason {
  id: string;
  title?: string;
  participants: StdParticipant[];
  rounds: StdRound[];
}
export interface StdGame {
  tpgVersion: string;
  id: string;
  title: string;
  mode: string;
  season?: number;
  createdAt: string;
  startsAt?: string | null;
  endsAt?: string | null;
  subSeasons: StdSubSeason[];
  ext?: Record<string, unknown>;
}

const toStd = (c: Coordinate): StdCoord => ({ lat: c.lat, lon: c.lng });
const iso = (ms: number): string => new Date(ms).toISOString();

export interface ContextToStandardArgs {
  /** Stable game id (the host context id). */
  id: string;
  title: string;
  format: CompetitionFormat;
  teams: HostTeam[];
  teamMode: TeamMode;
  /** Outcome-bearing rounds in order (locked rounds, optionally a folded-in live round). */
  rounds: HostRound[];
  status: 'live' | 'final';
  /** Resolve a player id to a display name (from the global registry). */
  nameOf: NameOf;
  /** Date.now() — passed in so the output is deterministic and testable. */
  generatedAt: number;
}

/** A round's targets as standard geometries. */
function snapshotTargets(snap: RoundSnapshot): StdTarget[] {
  const out: StdTarget[] = [];
  for (const t of snap.targets) {
    const at = parseCoordinate(t.input);
    if (!at) continue;
    if (snap.targetMode === 'line') {
      const end = t.lineEndInput ? parseCoordinate(t.lineEndInput) : null;
      // A line needs both endpoints; without the second, keep the start as a point.
      if (end) out.push({ type: 'line', path: [toStd(at), toStd(end)] });
      else out.push({ type: 'point', at: toStd(at) });
    } else if (snap.targetMode === 'circle') {
      // The standard has no circle geometry — keep the centre as a point and
      // stash the radius in `ext` (the "within radius" rule is the host's, not
      // the standard's, concern).
      out.push({ type: 'point', at: toStd(at), ext: { shape: 'circle', radiusKm: snap.circleRadius } });
    } else {
      out.push({ type: 'point', at: toStd(at) });
    }
  }
  return out;
}

/**
 * An id or a name can spell out a Discord account: an older bot player's `p-d-<digits>`, or a
 * username that's nothing but a snowflake, which doesn't belong in a document that gets passed
 * around. Here they go by a number instead, the same one throughout the document, so `by` still
 * resolves to a participant.
 */
function plainIds(): (text: string) => string {
  const numbers = new Map<string, string>();
  return (text) =>
    text.replace(/p-d-(\d+)|\b(\d{15,})\b/g, (_found, botId: string | undefined, snowflake: string | undefined) => {
      const account = botId ?? snowflake!;
      if (!numbers.has(account)) numbers.set(account, `player-${numbers.size + 1}`);
      return numbers.get(account)!;
    });
}

/** One scored leaderboard row as a standard submission. */
function toSubmission(row: HostLeaderboardRow, plain: (text: string) => string): StdSubmission {
  const by = competitorKey((row.playerIds ?? []).map(plain));
  const coords = row.sourceCoords.length ? row.sourceCoords : [row.coord];
  const isTeam = row.players.length > 1;
  // We deliberately omit the photo `url` — those are player screenshots we don't
  // store or republish. Only the location (`at`) is exported; `url` is optional
  // in the standard, so dropping it keeps the document valid.
  const photos: StdPhoto[] = coords.map((c, i) => {
    const photo: StdPhoto = { at: toStd(c) };
    if (isTeam && row.players[i]) photo.by = plain(row.players[i]);
    return photo;
  });
  const sub: StdSubmission = { by, photos };
  // A two-photo team submission collapses to one marker (its midpoint).
  if (isTeam && coords.length > 1) sub.aggregate = 'midpoint';
  sub.score = row.points;
  sub.rank = row.rank;
  // The scored distance isn't modelled by the standard, so it rides in `ext` —
  // the escape hatch validators ignore.
  sub.ext = { distanceKm: row.distanceKm };
  // A host "score as" ruling: the photos stay where they were taken; this is
  // where the distance was measured from instead.
  if (row.scoredAt) sub.ext.scoredAt = toStd(row.scoredAt);
  if (row.scoreAs?.note) sub.ext.scoreNote = row.scoreAs.note;
  return sub;
}

/** Participants: the roster first (real team names/order), then anyone who only
 *  appears in a round result. Keyed by the same competitorKey submissions use,
 *  so every `submission.by` resolves to a participant. */
function participantsOf(args: ContextToStandardArgs, plain: (text: string) => string): StdParticipant[] {
  const map = new Map<string, StdParticipant>();
  const add = (rawKey: string, name: string, members?: string[]) => {
    // Sorted again once the ids are plain, or a team's key wouldn't match its submissions' `by`.
    const key = competitorKey(rawKey.split('|').map(plain));
    if (!key || map.has(key)) return;
    const real = (members ?? []).filter(Boolean).map(plain);
    // `members` marks a team; a solo player (team of one) omits it.
    map.set(key, { id: key, name: plain(name), ...(real.length > 1 ? { members: real } : {}) });
  };
  const teamByKey = new Map(args.teams.map((t) => [competitorKey(t.memberIds), t] as const));
  for (const c of formatCompetitors(args.format, args.teams, args.teamMode, args.nameOf)) {
    add(c.key, c.name, teamByKey.get(c.key)?.memberIds.map(args.nameOf));
  }
  for (const r of args.rounds) {
    for (const row of r.outcome?.rows ?? []) {
      add(competitorKey(row.playerIds ?? []), row.name, row.players);
    }
  }
  return [...map.values()];
}

export function contextToStandard(args: ContextToStandardArgs): StdGame {
  const plain = plainIds();
  const rounds: StdRound[] = args.rounds.map((r) => ({
    id: r.id || `r${r.index}`,
    title: r.name || `Round ${r.index}`,
    ...(r.lockedAt ? { endsAt: iso(r.lockedAt) } : {}),
    targets: snapshotTargets(r.snapshot),
    submissions: (r.outcome?.rows ?? []).map((row) => toSubmission(row, plain)),
  }));

  const lockTimes = args.rounds.map((r) => r.lockedAt).filter((n): n is number => !!n);

  return {
    tpgVersion: TPG_STD_VERSION,
    id: args.id || 'tpg-game',
    title: args.title,
    mode: args.format.mode,
    createdAt: iso(args.generatedAt),
    ...(lockTimes.length ? { startsAt: iso(Math.min(...lockTimes)) } : {}),
    endsAt: args.status === 'final' && lockTimes.length ? iso(Math.max(...lockTimes)) : null,
    subSeasons: [{ id: 'A', participants: participantsOf(args, plain), rounds }],
    ext: {},
  };
}

/** Serialize a host competition to a TPG-STD YAML document. */
export function contextToStandardYaml(args: ContextToStandardArgs): string {
  return (
    `# TPG Game-State Standard ${TPG_STD_VERSION} — exported from Cellery's TPG Tools\n` +
    '# Spec: https://tpg-std.odder.dev\n' +
    toYaml(contextToStandard(args)) +
    '\n'
  );
}
