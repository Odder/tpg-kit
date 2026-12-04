/**
 * The classic link format (`t=`, `pl=`, `pn=`, `f=`, `v=`, `l=`, `sc=` — see
 * lib/url-state.ts) in and out of the Analysis page.
 *
 * IN: host announcements, leaderboards and the Games pages all speak this
 * format; /analysis reads it next to its own `?s=` setup shares. A link with
 * only a target lands in the setup you're in; a link carrying a FIELD
 * (players) is a whole round and gets offered as a new setup.
 *
 * OUT: "Open in Classic" — the current setup as a classic-page link, for the
 * features only the classic pages have. The classic format is flat (players,
 * no members), so closest teams travel merged and midpoint teams as the
 * consecutive A, B pairs Midpoint Multi already understands.
 */
import {
  decodeURLState,
  hasURLState,
  encodeURLState,
  urlTargetsToImportEntries,
  urlTypeToTargetMode,
  targetModeToUrlType,
  midToMyMapsUrl,
  type URLPlayer,
  type URLTargetState,
} from '@tpg-kit/links';
import { parseCoordinate } from '@tpg-kit/geo';
import type { Coordinate, Point, TargetMode } from '@tpg-kit/geo';
import type { LabShareState, ShareCompetitor, ShareMemberRef } from './share';

type Scoring = 'closest' | 'midpoint';

export interface LinkImport {
  scoring?: Scoring;
  targets?: { entries: { input: string; lineEndInput: string }[]; mode: TargetMode; circleRadius?: number };
  /** Players with their points inline (pl=). */
  players?: URLPlayer[];
  /** Players to load by name from the tracker (pn=). */
  playerNames?: string[];
  filter?: { url: string; mode: 'inside' | 'outside' };
  view?: { lat: number; lng: number; zoom: number };
  voronoi?: boolean;
}

/** Parse a classic-format query string, or null when it carries nothing. */
export function readLinkImport(search: string): LinkImport | null {
  if (!hasURLState(search)) return null;
  const s = decodeURLState(search);
  if (!s) return null;
  const out: LinkImport = {};
  if (s.scoring) out.scoring = s.scoring;
  if (s.targets) {
    const mode = urlTypeToTargetMode(s.targets.type);
    const radius = mode === 'circle' ? s.targets.entries[0]?.[2] : undefined;
    out.targets = {
      entries: urlTargetsToImportEntries(s.targets),
      mode,
      ...(radius != null && radius > 0 ? { circleRadius: radius } : {}),
    };
  }
  if (s.players?.length) out.players = s.players;
  if (s.playerNames?.length) out.playerNames = s.playerNames;
  if (s.filter) out.filter = { url: midToMyMapsUrl(s.filter.mid), mode: s.filter.mode === 'o' ? 'outside' : 'inside' };
  if (s.view) out.view = s.view;
  if (s.layers && 'voronoi' in s.layers) out.voronoi = s.layers.voronoi;
  return Object.keys(out).length ? out : null;
}

/** A field (players) makes a link a whole round, not just a target. */
export const isFieldLink = (l: LinkImport) => !!(l.players?.length || l.playerNames?.length);

/** One incoming player — points inline, or a tracker id resolved on apply. */
export interface LinkPlayer {
  name: string;
  points?: Coordinate[];
  discordId?: string;
}

const round5 = (n: number) => Math.round(n * 1e5) / 1e5;

function memberRef(p: LinkPlayer): ShareMemberRef {
  if (p.discordId) return { n: p.name, u: p.discordId };
  return { n: p.name, p: (p.points ?? []).map((c) => [round5(c.lat), round5(c.lng)] as [number, number]) };
}

/**
 * Link players → roster. Closest: one competitor each. Midpoint: consecutive
 * players pair into teams of two (A × B) — the classic convention; an odd
 * last player becomes a lone member the page flags as needing a partner.
 */
export function linkRoster(players: LinkPlayer[], scoring: Scoring): ShareCompetitor[] {
  if (scoring === 'closest') return players.map((p) => ({ n: p.name, m: [memberRef(p)] }));
  const out: ShareCompetitor[] = [];
  for (let i = 0; i < players.length; i += 2) {
    const a = players[i];
    const b = players[i + 1];
    out.push(b ? { n: `${a.name} × ${b.name}`, m: [memberRef(a), memberRef(b)] } : { n: a.name, m: [memberRef(a)] });
  }
  return out;
}

/**
 * What to say when a link's players-by-name (pn=) didn't all load — shared with
 * the classic Closest page. An empty players list means the tracker was never
 * imported; otherwise those names aren't in it (or go by another name there).
 */
export function missingPlayersNotice(missing: string[], knownPlayers: number): string {
  if (knownPlayers === 0) {
    const n = missing.length;
    return `I couldn't load the link's ${n === 1 ? 'player' : `${n} players`}: your players list is empty. Import the tracker (Tracker → Settings), then open the link again.`;
  }
  const shown = missing.slice(0, 8).join(', ') + (missing.length > 8 ? ` and ${missing.length - 8} more` : '');
  return `Couldn't find ${shown} in your players. They may not be in the tracker, or go by another name there. Add them by hand if you know who they are.`;
}

/** A field link as the page's own share shape — the same apply path as `?s=`. */
export function linkToShareState(link: LinkImport, roster: ShareCompetitor[], fallback: Scoring): LabShareState {
  return {
    v: 1,
    mode: link.scoring ?? fallback,
    tm: link.targets?.mode ?? 'point',
    cr: link.targets?.circleRadius ?? 500,
    targets: (link.targets?.entries ?? []).map((e) => ({ i: e.input, ...(e.lineEndInput ? { l: e.lineEndInput } : {}) })),
    roster,
  };
}

// ── out: the current setup as a classic-page link ──

export interface ClassicMember {
  name: string;
  points: Point[];
  /** Tracker player — travels by name (compact), resolved by the classic page. */
  discordId?: string;
}

export interface ClassicInput {
  scoring: Scoring;
  targets: { input: string; lineEndInput: string }[];
  targetMode: TargetMode;
  circleRadius: number;
  /** Enabled members only. */
  competitors: { name: string; members: ClassicMember[] }[];
}

function classicTargets(input: ClassicInput): URLTargetState | undefined {
  // Midpoint scores against points only — line/circle geometry doesn't apply.
  const mode: TargetMode = input.scoring === 'midpoint' ? 'point' : input.targetMode;
  const type = targetModeToUrlType(mode);
  const entries: number[][] = [];
  for (const t of input.targets) {
    const c = parseCoordinate(t.input);
    if (!c) continue;
    if (type === 'l') {
      const end = parseCoordinate(t.lineEndInput);
      if (end) entries.push([c.lat, c.lng, end.lat, end.lng]);
    } else if (type === 'c') entries.push([c.lat, c.lng, input.circleRadius]);
    else entries.push([c.lat, c.lng]);
  }
  return entries.length ? { type, entries } : undefined;
}

const flatPoints = (members: ClassicMember[]): Coordinate[] => members.flatMap((m) => m.points.map((p) => ({ lat: p.lat, lng: p.lng })));

/** Path + query for the classic page that fits the setup best. */
export function classicPath(input: ClassicInput): string {
  const targets = classicTargets(input);
  const comps = input.competitors.filter((c) => c.members.length > 0);

  if (input.scoring === 'midpoint') {
    // Midpoint Multi reads consecutive players as A, B pairs.
    const players: URLPlayer[] = [];
    for (const c of comps) {
      if (c.members.length !== 2) continue;
      for (const m of c.members) players.push({ name: m.name, points: flatPoints([m]) });
    }
    return `/midpoint/multi${encodeURLState({ targets, ...(players.length ? { players } : {}) })}`;
  }

  // One tracker player per competitor travels by name — a fraction of the size.
  const allByName = comps.length > 0 && comps.every((c) => c.members.length === 1 && c.members[0].discordId);
  if (comps.length <= 1) {
    const c = comps[0];
    if (!c) return `/closest/single${encodeURLState({ targets })}`;
    return `/closest/single${encodeURLState(
      allByName ? { targets, playerNames: [c.members[0].name] } : { targets, players: [{ name: c.name, points: flatPoints(c.members) }] },
    )}`;
  }
  return `/closest/multi${encodeURLState(
    allByName
      ? { targets, playerNames: comps.map((c) => c.members[0].name) }
      : { targets, players: comps.map((c) => ({ name: c.name, points: flatPoints(c.members) })) },
  )}`;
}
