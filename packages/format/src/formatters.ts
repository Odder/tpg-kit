/**
 * Output formatting for the Host tools: the round-announcement Discord
 * message, and leaderboard exports (Discord text, TSV, KML).
 */

import { googleMapsUrl } from '@tpg-kit/geo';
import { plusCode, plusCodeUrl } from '@tpg-kit/geo';
import { targetModeToUrlType } from '@tpg-kit/links';
import { toolPath, type ToolLinkOptions } from '@tpg-kit/links';
import { countriesLoaded } from '@tpg-kit/targets';
import { renderRow, buildToken, defaultExportContext, distanceAmountKm, discordMention, type ExportContext, type ExportOptions } from './export-format';

// Discord mention lives in export-format (the `{mention}` result token shares
// it); re-exported here so existing importers keep their `formatters` import.
export { discordMention } from './export-format';
import type { TargetMode } from '@tpg-kit/geo';
import type { AnnouncementTemplate, HostLeaderboardRow, MessageSettings, ScorerKind, ScoreTarget } from '@tpg-kit/scoring';
import type { GeneratedTarget, GenerationSettings } from '@tpg-kit/targets';

// ─── Round announcement ──────────────────────────────────────

/** Human description of the generation area, for the {area} placeholder and UI. */
export function areaLabel(generation: GenerationSettings): string {
  switch (generation.area) {
    case 'world':
      return 'Whole world';
    case 'land':
      return 'Land only';
    case 'water':
      return 'Water only';
    case 'countries': {
      const countries = countriesLoaded();
      const names = generation.countryCodes.map((key) => countries?.find((c) => c.key === key)?.name ?? key);
      if (names.length === 0) return 'Countries (none selected)';
      if (names.length <= 4) return names.join(', ');
      return `${names.slice(0, 3).join(', ')} +${names.length - 3} more`;
    }
    case 'custom':
      return generation.customGeoJsonName || 'Custom area';
  }
}

/** A variable value: plain text, or a function of the token's `:arg` ({end:relative}). */
type FillValue = string | ((arg?: string) => string);

function fill(template: string, values: Record<string, FillValue>): string {
  return template.replace(/\{(\w+)(?::([^}]*))?\}/g, (whole, key: string, arg?: string) => {
    const v = values[key];
    if (v === undefined) return whole;
    return typeof v === 'function' ? v(arg) : v;
  });
}

// Discord timestamp styles for {end:…} — Discord renders <t:unix:style> in
// each reader's own timezone. Default (no arg) is f: short date & time.
const END_STYLES: Record<string, string> = {
  relative: 'R',
  date: 'D',
  time: 't',
  full: 'F',
};

/** `{end}` → `<t:unix:style>`, from a datetime-local string; '' if unset/invalid. */
function discordTimestamp(local: string | undefined, arg?: string): string {
  if (!local) return '';
  const ms = Date.parse(local);
  if (!Number.isFinite(ms)) return '';
  return `<t:${Math.floor(ms / 1000)}:${END_STYLES[arg ?? ''] ?? 'f'}>`;
}

/** One not-yet-submitted player, as {missing}/{missingCount} see them. */
export interface MissingPlayer {
  /** Their registry id, for what needs more than a name (a real ping). */
  id?: string;
  name: string;
  /** How many locked rounds back they last submitted (1 = the previous round).
   *  Absent = they've never submitted — {missing:played:N} drops them. */
  lastPlayedAgo?: number;
  /** Opted out of reminder pings: {missing} never lists them (a list is
   *  directed at people), but {missingCount} still counts them (an aggregate). */
  optedOut?: boolean;
}

/** Round-scoped context beyond the targets — fills {verify} {round} {leaderboard} {end} {missing} {winner} {podium} {results}. */
export interface AnnouncementExtras {
  /** Fair Draw verify link, once the round is committed. */
  verifyUrl?: string;
  /** The round this announcement is for (live round, or the next one). */
  roundNumber?: number;
  /** Public leaderboard slug, once the competition is published. */
  leaderboardSlug?: string;
  /** Round end as a datetime-local string (host's timezone). */
  roundEnd?: string;
  /** EVERY roster player with no counted submission yet (feeds {missing} and
   *  {missingCount}). Opted-out players ride along flagged — {missing} drops
   *  them, {missingCount} counts them. */
  missingPlayers?: MissingPlayer[];
  /** The round's leaderboard, rank-sorted — feeds {winner} {podium} {results} {resultCount}. */
  rows?: HostLeaderboardRow[];
  /** Pre-resolved {maplink} (e.g. a shortened multi-target URL). Falls back to
   *  a freshly built link when absent. */
  mapLinkUrl?: string;
  /** Lower-cased player name → Discord handle/id, for real @mentions. */
  discordTags?: Record<string, string>;
}

/**
 * The app's settings an announcement reads, passed in: the distance unit (`unit`, default
 * km), where the {maplink} fallback opens (`analysisLinks`, default off) and the public site
 * the links point at (`siteUrl`, the site's origin, which the site passes: D60). Left out, the
 * first two are the shipped default.
 */
export interface AnnouncementOptions extends ExportOptions, ToolLinkOptions {
  siteUrl: string;
}

// ─── Results token ({results} — one unified variable) ──
// {winner}/{podium} are just {results} with a range: winner = place 1 (as an
// inline fact), podium = top 3. The one {results:<range>[:<fact>]} token covers
// all three; {winner}/{podium} stay as back-compat aliases in the renderer.

/**
 * Single-value facts a result row can render inline, as the export token each
 * one borrows. The fact's own modifiers ride along ({results:place:1:distance:mi:2}
 * → {distance:mi:2}), so a fact formats exactly like its result-line token — and
 * distance carries its unit label, which follows the distance's unit.
 */
const RESULT_FACT_TOKEN: Record<string, (args: string[]) => string> = {
  name: (a) => buildToken('name', a),
  distance: (a) => `${buildToken('distance', a)} {unit}`,
  points: (a) => buildToken('points', a),
  coords: (a) => buildToken('coords', a),
  location: () => '{location}',
  maps: (a) => buildToken('gmaps', a),
};
const RESULT_FACTS = new Set(['mention', ...Object.keys(RESULT_FACT_TOKEN)]);

/** One row rendered as a single inline fact (`mention` resolves the Discord tag). */
function rowFact(row: HostLeaderboardRow, fact: string, args: string[], ctx: ExportContext, tags?: Record<string, string>): string {
  if (fact === 'mention') return discordMention(row.name, tags?.[row.name.toLowerCase()]);
  return renderRow((RESULT_FACT_TOKEN[fact] ?? RESULT_FACT_TOKEN.name)(args), row, ctx).trim();
}

interface ResultsArg {
  kind: string;
  /** The amount as typed ("3", "2-5", "500m"). */
  spec: string;
  /** Primary amount / lower bound. */
  a: number;
  /** Upper bound for range kinds (places / points-between), else null. */
  b: number | null;
  /** Optional inline fact (name / mention / distance …) — renders inline, not as lines. */
  fact: string | null;
  /** The fact's own modifiers ("mi", "2" in "place:1:distance:mi:2"). */
  factArgs: string[];
}

/**
 * Parse a {results}/{resultCount} arg: "top:3", "bottom:2", "place:5",
 * "places:2-5", "within:5", "beyond:100", "points:4000", "points:2000-5000",
 * then an optional fact with its own modifiers ("place:1:mention",
 * "place:1:distance:mi:2"). Numbers use "A-B" for a range; a distance band may
 * name its unit ("within:500m", "beyond:3mi"). An unrecognised kind falls
 * through to "everyone".
 */
export function parseResultsArg(arg: string | undefined): ResultsArg {
  if (!arg) return { kind: '', spec: '', a: NaN, b: null, fact: null, factArgs: [] };
  const parts = arg.split(':').map((s) => s.trim());
  const kind = parts[0];
  let rest = parts.slice(1);
  let fact: string | null = null;
  let factArgs: string[] = [];
  const at = rest.findIndex((p) => RESULT_FACTS.has(p));
  if (at >= 0) {
    fact = rest[at];
    factArgs = rest.slice(at + 1).filter(Boolean);
    rest = rest.slice(0, at);
  }
  const spec = rest[0] ?? '';
  let a = NaN,
    b: number | null = null;
  if (spec.includes('-')) {
    const [x, y] = spec.split('-');
    a = Number(x);
    b = Number(y);
  } else {
    a = Number(spec);
  }
  return { kind, spec, a, b, fact, factArgs };
}

/**
 * Narrow the rank-sorted rows to the subset a {results} arg names. All ranks are
 * tie-aware (a "place" can hold several players), because ranks share on ties.
 *   (none)       → everyone
 *   top:N        → places 1…N        bottom:N  → the worst N places
 *   place:N      → exactly place N   places:A-B→ places A…B
 *   within:N     → distance ≤ N      beyond:N  → distance > N
 *                  (N in the host's unit, or its own: within:500m, beyond:3mi)
 *   points:N     → score ≥ N         points:A-B→ score between A and B
 */
function filterRows(rows: HostLeaderboardRow[], arg: string | undefined, ctx: ExportContext): HostLeaderboardRow[] {
  const { kind, spec, a, b } = parseResultsArg(arg);
  if (!kind) return rows;
  switch (kind) {
    case 'within':
    case 'beyond': {
      const km = distanceAmountKm(spec, ctx);
      if (!Number.isFinite(km)) return rows;
      return rows.filter((r) => (kind === 'within' ? r.distanceKm <= km : r.distanceKm > km));
    }
    case 'top':
      return Number.isFinite(a) ? rows.filter((r) => r.rank <= a) : rows;
    case 'place':
      return Number.isFinite(a) ? rows.filter((r) => r.rank === a) : rows;
    case 'places': {
      if (!Number.isFinite(a) || b == null || !Number.isFinite(b)) return rows;
      const [lo, hi] = [Math.min(a, b), Math.max(a, b)];
      return rows.filter((r) => r.rank >= lo && r.rank <= hi);
    }
    case 'bottom': {
      if (!Number.isFinite(a)) return rows;
      const ranks = [...new Set(rows.map((r) => r.rank))].sort((x, y) => x - y);
      const cut = ranks[Math.max(0, ranks.length - Math.floor(a))];
      return cut == null ? rows : rows.filter((r) => r.rank >= cut);
    }
    case 'points':
      if (b != null && Number.isFinite(b)) return rows.filter((r) => r.points >= Math.min(a, b) && r.points <= Math.max(a, b));
      return Number.isFinite(a) ? rows.filter((r) => r.points >= a) : rows;
    default:
      return rows;
  }
}

/**
 * Render a {results} token: the filtered rows either as inline facts joined
 * together (when the arg ends in a fact — `mention` joins with spaces so pings
 * work, the rest with commas) or, by default, one per line through `resultLine`.
 */
function renderResults(rows: HostLeaderboardRow[], arg: string | undefined, resultLine: string, ctx: ExportContext, tags?: Record<string, string>): string {
  const filtered = filterRows(rows, arg, ctx);
  const { fact, factArgs } = parseResultsArg(arg);
  if (fact) {
    const sep = fact === 'mention' ? ' ' : ', ';
    return filtered
      .map((r) => rowFact(r, fact, factArgs, ctx, tags))
      .filter(Boolean)
      .join(sep);
  }
  if (!resultLine) return '';
  return filtered.map((r) => renderRow(resultLine, r, ctx)).join('\n');
}

/** Render the top-N rows as lines (back-compat for {podium}). */
function renderResultLines(rows: HostLeaderboardRow[], resultLine: string, ctx: ExportContext): string {
  if (!resultLine) return '';
  return rows.map((r) => renderRow(resultLine, r, ctx)).join('\n');
}

/**
 * Parse a {missing}/{missingCount} arg into its two independent pieces:
 * an optional `played:N` filter (only players who submitted within the last N
 * locked rounds) and a render style ('' = @mentions, 'names', 'list'). Both
 * orders parse ("played:2:list" and "list:played:2"), and a bare `played`
 * means the previous round (N = 1).
 */
function missingArg(arg?: string): { withinRounds: number | null; style: string } {
  const parts = (arg ?? '').split(':').filter(Boolean);
  let withinRounds: number | null = null;
  let style = '';
  for (let i = 0; i < parts.length; i++) {
    if (parts[i] === 'played') {
      const n = Number(parts[i + 1]);
      if (Number.isFinite(n) && n >= 1) {
        withinRounds = Math.floor(n);
        i++;
      } else withinRounds = 1;
    } else {
      style = parts[i];
    }
  }
  return { withinRounds, style };
}

/** The missing players a `played:N` filter keeps (null filter keeps everyone). */
function filterMissing(players: MissingPlayer[], withinRounds: number | null): MissingPlayer[] {
  if (withinRounds == null) return players;
  return players.filter((p) => p.lastPlayedAgo != null && p.lastPlayedAgo <= withinRounds);
}

/** The people a template's `{missing}` would list, for sending them something other than this text. */
export function missingListedBy(template: string, players: MissingPlayer[]): MissingPlayer[] {
  const token = template.match(/\{missing(?::([^}]*))?\}/);
  if (!token) return [];
  return filterMissing(players, missingArg(token[1]).withinRounds).filter((p) => !p.optedOut);
}

/** `{missing}` → the not-yet-submitted list: @mentions (default), names, or a
 *  bullet list, optionally narrowed to recent participants (`played:N`).
 *  Opted-out players NEVER appear in any format — the list is directed at
 *  people. ({missingCount} is a bare aggregate, so it does count them.) */
function missingList(players: MissingPlayer[], arg?: string, tags?: Record<string, string>): string {
  const { withinRounds, style } = missingArg(arg);
  const names = filterMissing(players, withinRounds)
    .filter((p) => !p.optedOut)
    .map((p) => p.name);
  if (style === 'names') return names.join(', ');
  if (style === 'list') return names.map((n) => `- ${n}`).join('\n');
  return names.map((n) => discordMention(n, tags?.[n.toLowerCase()])).join(' ');
}

/** Missing players as @mentions, for copying. It's the same list as `{missing}`, so opt-outs hold here too. */
export const missingMentions = (players: MissingPlayer[], tags?: Record<string, string>): string => missingList(players, undefined, tags);

/**
 * A single "View on the map" link encoding every generated target — so a round
 * of lines can be shared as one link instead of listing all the coordinates.
 * Opens whichever page the `analysisLinks` option points generated links at
 * (toolPath, @tpg-kit/links). No scoring mode rides along — generation settings don't
 * know the competition's scorer — so it lands on the closest-side page, and in
 * Analysis the reader's setup keeps its own mode. `base` is the public site that renders
 * shared targets (so Discord links work for everyone): the site passes its origin (D60).
 */
export function buildTargetsMapUrl(targets: GeneratedTarget[], generation: GenerationSettings, base: string, options: ToolLinkOptions = {}): string {
  if (targets.length === 0) return '';
  const mode = generation.targetMode === 'circle' ? 'circle' : generation.targetMode === 'line' ? 'line' : 'point';
  const type = targetModeToUrlType(mode);
  const entries: number[][] = targets.map((t) => {
    if (type === 'l' && t.lineEnd) return [t.coord.lat, t.coord.lng, t.lineEnd.lat, t.lineEnd.lng];
    if (type === 'c') return [t.coord.lat, t.coord.lng, t.radius ?? 500];
    return [t.coord.lat, t.coord.lng];
  });
  if (entries.length === 0) return '';
  return `${base}${toolPath({ targets: { type, entries } }, 'single', options)}`;
}

/** What the announcement renderer needs — both the legacy `MessageSettings`
 *  and a single `AnnouncementTemplate` satisfy it. */
export type AnnouncementContent = Pick<MessageSettings, 'template' | 'targetLine'> & Partial<Pick<AnnouncementTemplate, 'resultLine' | 'lineTemplates'>>;

/**
 * The line template a list variable renders each item with. Prefers the
 * per-variable override (`lineTemplates[base]`), then the legacy shared line
 * ({targets}→targetLine, {podium}/{results}→resultLine).
 */
export function lineFor(message: AnnouncementContent, base: 'targets' | 'podium' | 'results'): string {
  const override = message.lineTemplates?.[base];
  if (override !== undefined) return override;
  return (base === 'targets' ? message.targetLine : message.resultLine) ?? '';
}

export function renderTargetLine(target: GeneratedTarget, index: number, message: AnnouncementContent): string {
  // Always 6 decimals — the app-wide coordinate precision, and exactly what
  // generated targets are clamped to, so {coords} matches {gmaps} digit for digit.
  const p = 6;
  const values: Record<string, string> = {
    i: String(index + 1),
    lat: target.coord.lat.toFixed(p),
    lng: target.coord.lng.toFixed(p),
    coords: `${target.coord.lat.toFixed(p)}, ${target.coord.lng.toFixed(p)}`,
    gmaps: googleMapsUrl(target.coord.lat, target.coord.lng),
    pluscode: plusCode(target.coord.lat, target.coord.lng),
    pluscodeurl: plusCodeUrl(target.coord.lat, target.coord.lng),
  };
  if (target.lineEnd) {
    values.lat2 = target.lineEnd.lat.toFixed(p);
    values.lng2 = target.lineEnd.lng.toFixed(p);
    values.coords2 = `${target.lineEnd.lat.toFixed(p)}, ${target.lineEnd.lng.toFixed(p)}`;
    values.gmaps2 = googleMapsUrl(target.lineEnd.lat, target.lineEnd.lng);
    values.pluscode2 = plusCode(target.lineEnd.lat, target.lineEnd.lng);
    values.pluscodeurl2 = plusCodeUrl(target.lineEnd.lat, target.lineEnd.lng);
  }
  return fill(lineFor(message, 'targets'), values);
}

/** Render the full copy-pastable round announcement. */
export function renderAnnouncement(
  targets: GeneratedTarget[],
  message: AnnouncementContent,
  generation: GenerationSettings,
  extras: AnnouncementExtras = {},
  options: AnnouncementOptions,
): string {
  const targetLines = targets.map((t, i) => renderTargetLine(t, i, message)).join('\n');
  const rows = extras.rows ?? [];
  const site = options.siteUrl;
  // discordTags rides in the context so the per-result-line {mention} token can
  // resolve each player's handle, the same source {missing}/{winner} mentions use.
  const ctx: ExportContext = { ...defaultExportContext(options), discordTags: extras.discordTags };
  return fill(message.template, {
    targets: targetLines,
    count: String(targets.length),
    maplink: extras.mapLinkUrl ?? buildTargetsMapUrl(targets, generation, site, options),
    verify: extras.verifyUrl ?? '',
    round: extras.roundNumber != null ? String(extras.roundNumber) : '',
    leaderboard: extras.leaderboardSlug ? `${site}/leaderboard/${extras.leaderboardSlug}` : '',
    end: (arg) => discordTimestamp(extras.roundEnd, arg),
    missing: (arg) => missingList(extras.missingPlayers ?? [], arg, extras.discordTags),
    missingCount: (arg) => String(filterMissing(extras.missingPlayers ?? [], missingArg(arg).withinRounds).length),
    // The one results token — {winner}/{podium} are back-compat shorthands for it.
    results: (arg) => renderResults(rows, arg, lineFor(message, 'results'), ctx, extras.discordTags),
    winner: (arg) => renderResults(rows, `place:1:${arg || 'name'}`, lineFor(message, 'results'), ctx, extras.discordTags),
    podium: renderResultLines(rows.slice(0, 3), lineFor(message, 'podium'), ctx),
    resultCount: (arg) => String(filterRows(rows, arg, ctx).length),
  });
}

/** Discord caps a message at 2000 chars. Pack lines into ≤ limit-sized chunks. */
export function splitDiscordMessages(text: string, limit = 1990): string[] {
  if (text.length <= limit) return [text];
  const parts: string[] = [];
  let current = '';
  for (const line of text.split('\n')) {
    if (line.length > limit) {
      // A single line longer than the limit — hard-split it.
      if (current) {
        parts.push(current);
        current = '';
      }
      for (let i = 0; i < line.length; i += limit) parts.push(line.slice(i, i + limit));
      continue;
    }
    const next = current ? `${current}\n${line}` : line;
    if (next.length > limit) {
      parts.push(current);
      current = line;
    } else current = next;
  }
  if (current) parts.push(current);
  return parts;
}

// ─── KML ─────────────────────────────────────────────────────
// The writer itself lives in lib/kml/writer (self-contained, so the Worker can
// bundle it); re-exported here so existing importers keep their import.

import { competitionKML } from '@tpg-kit/kml';
export { competitionKML, type RoundKML } from '@tpg-kit/kml';

/**
 * Full round as KML (for Google My Maps / Earth): one top-level folder → one My
 * Maps layer, styled like a hand-built round (black location pin + podium pins).
 */
export function hostLeaderboardKML(
  rows: HostLeaderboardRow[],
  targets: ScoreTarget[],
  mode: TargetMode = 'point',
  circleRadius?: number,
  _scorer: ScorerKind = 'closest',
  /** Embed submission screenshots in the placemarks (player PII — off by default). */
  includeImages = false,
  title = 'TPG Round',
): string {
  return competitionKML(title, [{ label: title, rows, targets, mode, circleRadius }], includeImages);
}
