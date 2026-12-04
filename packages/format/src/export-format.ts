/**
 * User-defined leaderboard export formats.
 *
 * The host writes a per-row template with `{variable}` tokens — e.g.
 *   {rank}|{name}|{lat}|{long}|{points}
 *   {name}\t{distance:mi:1} mi
 * — plus an optional header line. Tokens accept colon-separated modifiers
 * ({distance:mi:1}, {lat:4}, {points:comma}), and literal `\t` / `\n` escape
 * into real tabs / newlines so spreadsheet (TSV) layouts stay editable in a
 * plain text field.
 *
 * Each variable is defined ONCE, in the `VARIABLES` registry below, as a single
 * object carrying everything about it: how to render it, which modifier
 * dimensions it accepts (the editor's grouped formatter chips), its palette
 * label/hint, and its plain-English tooltip. The renderer, the editor palette
 * (`exportVariables`), the tooltips (`describeToken`), and the known-token check
 * all derive from that one list — so adding or changing a variable is a single,
 * compiler-checked edit with nowhere to drift out of sync.
 */

import { googleMapsUrl, type DistanceUnit } from '@tpg-kit/geo';
import { SCORER_LABELS, type HostLeaderboardRow, type ScorerKind } from '@tpg-kit/scoring';
import type { Coordinate } from '@tpg-kit/base';

// ─── Distance units ──────────────────────────────────────────

export type UnitKey = 'km' | 'mi' | 'm' | 'nmi' | 'smoots';

const UNIT_PER_KM: Record<UnitKey, number> = {
  km: 1,
  mi: 0.621371,
  m: 1000,
  nmi: 0.539957,
  smoots: 1000 / 1.7018, // Oliver Smoot's height — the MIT bridge unit.
};

const UNIT_LABEL: Record<UnitKey, string> = {
  km: 'km',
  mi: 'mi',
  m: 'm',
  nmi: 'nmi',
  smoots: 'smoots',
};

const UNIT_WORD: Record<UnitKey, string> = {
  km: 'kilometres',
  mi: 'miles',
  m: 'metres',
  nmi: 'nautical miles',
  smoots: 'smoots',
};

const UNIT_ALIASES: Record<string, UnitKey> = {
  km: 'km',
  kilometer: 'km',
  kilometers: 'km',
  kilometre: 'km',
  kilometres: 'km',
  mi: 'mi',
  mile: 'mi',
  miles: 'mi',
  m: 'm',
  meter: 'm',
  meters: 'm',
  metre: 'm',
  metres: 'm',
  nmi: 'nmi',
  nm: 'nmi',
  nautical: 'nmi',
  smoot: 'smoots',
  smoots: 'smoots',
};

/** The unit an arg names (`mi`, `nautical`, …), or null if it isn't a unit. */
export function parseUnit(arg: string): UnitKey | null {
  return UNIT_ALIASES[arg.toLowerCase()] ?? null;
}

/** The first unit among a token's args, or null (= the context's default). */
function unitArg(args: string[]): UnitKey | null {
  for (const a of args) {
    const u = parseUnit(a);
    if (u) return u;
  }
  return null;
}

/** Map the app's distance-unit setting (passed in) onto this module's unit keys. */
function settingsUnit(u?: DistanceUnit): UnitKey {
  return u === 'miles' ? 'mi' : u === 'smoots' ? 'smoots' : 'km';
}

export interface ExportContext {
  /** Unit used when `{distance}` carries no explicit unit modifier. */
  defaultUnit: UnitKey;
  /** Lower-cased player name → Discord handle/id, for the `{mention}` token.
   *  Set only on the round-announcement path; leaderboard exports omit it, so
   *  `{mention}` there falls back to `@name`. */
  discordTags?: Record<string, string>;
  /** The unit of the `{distance}` in the line being rendered, when it names one:
   *  a bare `{unit}` beside `{distance:mi}` says "mi", not the default. */
  lineUnit?: UnitKey;
}

/** The app's settings an export reads: its distance unit (default 'km', the settings default). */
export interface ExportOptions {
  unit?: DistanceUnit;
}

export function defaultExportContext({ unit }: ExportOptions = {}): ExportContext {
  return { defaultUnit: settingsUnit(unit) };
}

/**
 * A typed distance amount in kilometres: "5" (the context's unit), "500m",
 * "3mi", "2.5 km". NaN when it isn't a number with an optional unit — callers
 * treat that as "no filter", like any other unreadable amount.
 */
export function distanceAmountKm(spec: string, ctx: ExportContext): number {
  const m = /^(\d*\.?\d+)\s*([a-z]*)$/i.exec(spec.trim());
  if (!m) return NaN;
  const unit = m[2] ? parseUnit(m[2]) : ctx.defaultUnit;
  return unit ? Number(m[1]) / UNIT_PER_KM[unit] : NaN;
}

// ─── Arg primitives (shared by renderers and modifier dimensions) ─

const isInt = (s: string) => /^\d+$/.test(s);

/** `{lat:4}` → 4 — the first integer arg, or `fallback`. */
function firstInt(args: string[], fallback: number): number {
  for (const a of args) if (isInt(a)) return parseInt(a, 10);
  return fallback;
}

/** Distance-format keywords (non-precision) understood by `{distance}`. */
const DISTANCE_MODES = ['round', 'rounded', 'fixed', 'smart', 'raw'];

/** A source selector: `s1` → index 0, `s2` → index 1. */
const SOURCE_RE = /^s(\d+)$/i;

/** The 0-based source index an `s1`/`s2` arg names, or null if none present. */
function sourceIndex(args: string[]): number | null {
  for (const a of args) {
    const m = SOURCE_RE.exec(a);
    if (m) return parseInt(m[1], 10) - 1;
  }
  return null;
}

/**
 * Which point a coordinate token refers to. Default is the scored point
 * (`row.coord` — the submission, or the team midpoint). An `s1` / `s2` modifier
 * instead picks one of the source coordinates that produced it. Returns
 * undefined when the row has no source at that position, so callers render an
 * empty cell.
 */
function pickCoord(row: HostLeaderboardRow, args: string[]): Coordinate | undefined {
  const i = sourceIndex(args);
  return i === null ? row.coord : row.sourceCoords[i];
}

/** The name behind a token: an `s1` / `s2` modifier picks that player. */
function pickName(row: HostLeaderboardRow, args: string[]): string {
  const i = sourceIndex(args);
  return i === null ? row.name : (row.players[i] ?? '');
}

// ─── Value formatting ────────────────────────────────────────

/** Magnitude-aware precision. */
function smartPrecision(value: number): string {
  if (value < 1) return value.toFixed(3);
  if (value < 10) return value.toFixed(2);
  if (value < 100) return value.toFixed(1);
  return String(Math.round(value));
}

function renderDistance(km: number, args: string[], ctx: ExportContext): string {
  const unit = unitArg(args) ?? ctx.defaultUnit;
  let decimals: number | null = null;
  let mode: 'smart' | 'round' | 'fixed' = 'smart';
  for (const arg of args) {
    const a = arg.toLowerCase();
    if (parseUnit(a)) continue;
    if (a === 'round' || a === 'rounded') mode = 'round';
    else if (a === 'smart' || a === 'raw') mode = 'smart';
    else if (a === 'fixed') mode = mode === 'smart' ? 'fixed' : mode;
    else if (isInt(a)) {
      decimals = parseInt(a, 10);
      mode = 'fixed';
    }
  }
  const value = km * UNIT_PER_KM[unit];
  if (mode === 'round') return String(Math.round(value));
  if (mode === 'fixed') return value.toFixed(decimals ?? 2);
  return smartPrecision(value);
}

/** Strip characters that would corrupt a delimited cell (tabs, newlines). */
function cleanCell(value: string): string {
  return value.replace(/[\t\r\n]+/g, ' ').trim();
}

function renderName(name: string, args: string[]): string {
  let out = cleanCell(name);
  for (const a of args) {
    const m = a.toLowerCase();
    if (m === 'upper') out = out.toUpperCase();
    else if (m === 'lower') out = out.toLowerCase();
  }
  return out;
}

function renderPoints(points: number, args: string[]): string {
  return args.some((a) => /^comma/.test(a.toLowerCase())) ? points.toLocaleString('en-US') : String(points);
}

function renderCoord(c: Coordinate | undefined, args: string[]): string {
  if (!c) return '';
  const p = firstInt(args, 5);
  return `${c.lat.toFixed(p)}, ${c.lng.toFixed(p)}`;
}

function medal(rank: number): string {
  return rank === 1 ? '🥇' : rank === 2 ? '🥈' : rank === 3 ? '🥉' : `#${rank}`;
}

/**
 * A Discord mention for a player: a numeric user ID becomes a real ping
 * (`<@id>`), a handle becomes `@handle`, and no stored handle falls back to
 * `@name` (what the host would have typed by hand). Shared by the `{mention}`
 * result token and the `{missing}`/`{winner}` announcement tokens.
 */
export function discordMention(name: string, discord?: string): string {
  const d = discord?.trim();
  if (!d) return `@${name}`;
  return /^\d{5,}$/.test(d) ? `<@${d}>` : `@${d.replace(/^@/, '')}`;
}

export function ordinal(n: number): string {
  const tens = n % 100;
  if (tens >= 11 && tens <= 13) return `${n}th`;
  return `${n}${['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`;
}

// ─── Description helpers (for chip tooltips) ──────────────────

const ORDINAL_WORDS = ['', 'first', 'second', 'third', 'fourth', 'fifth'];
function ordinalWord(n: number): string {
  return ORDINAL_WORDS[n] ?? ordinal(n);
}

const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** What the scored ("aggregate") point is, in prose, per scoring mode. */
const AGGREGATE_NOUN: Record<ScorerKind, string> = {
  closest: 'the closest submission',
  furthest: 'the furthest submission',
  midpoint: 'the team midpoint',
};

/** The noun phrase for whichever coordinate a token resolves to. */
function coordSubject(args: string[], scorer: ScorerKind): string {
  const i = sourceIndex(args);
  return i === null ? AGGREGATE_NOUN[scorer] : `the ${ordinalWord(i + 1)} source coordinate behind it`;
}

/** A trailing precision clause for tooltips, e.g. ", to 4 decimal places". */
function precisionPhrase(args: string[]): string {
  for (const a of args) if (isInt(a)) return `, to ${a} decimal place${a === '1' ? '' : 's'}`;
  return '';
}

function casePhrase(args: string[]): string {
  return args.includes('upper') ? ', in UPPERCASE' : args.includes('lower') ? ', in lowercase' : '';
}

// ─── Modifier dimensions ─────────────────────────────────────

/** One either/or choice in a dimension. `value: ''` is the default (clears it). */
export interface ModifierOption {
  /** The colon-arg this option contributes (e.g. 'mi', '4', 's1'); '' = default. */
  value: string;
  label: string;
}

/**
 * A set of mutually-exclusive modifiers for a variable. Options within one
 * dimension are either/or; options from *different* dimensions combine. The
 * `match` predicate is the single definition of which args belong here — shared
 * by the renderer, the editor (find/replace), and grouping.
 */
export interface Dimension {
  /** Short heading shown in the formatter bar. */
  name: string;
  match: (arg: string) => boolean;
  /** Quick-pick options; a function so labels can depend on the scoring mode. */
  options: (scorer: ScorerKind) => ModifierOption[];
}

const DECIMALS_DIM: Dimension = {
  name: 'Decimals',
  match: isInt,
  options: () => [
    { value: '', label: 'Default' },
    { value: '2', label: '2 dp' },
    { value: '4', label: '4 dp' },
    { value: '6', label: '6 dp' },
  ],
};

/** Which point a coordinate uses — the scored point, or a source behind it. */
const POINT_DIM: Dimension = {
  name: 'Point',
  match: (a) => SOURCE_RE.test(a),
  options: (scorer) => [
    { value: '', label: SCORER_LABELS[scorer] },
    { value: 's1', label: 'Source 1' },
    { value: 's2', label: 'Source 2' },
  ],
};

/** Which name a token uses — the full row name, or one contributing player. */
const WHO_DIM: Dimension = {
  name: 'Who',
  match: (a) => SOURCE_RE.test(a),
  options: (scorer) => [
    { value: '', label: scorer === 'midpoint' ? 'Both' : 'Full' },
    { value: 's1', label: 'Player 1' },
    { value: 's2', label: 'Player 2' },
  ],
};

const CASE_DIM: Dimension = {
  name: 'Case',
  match: (a) => a === 'upper' || a === 'lower',
  options: () => [
    { value: '', label: 'Normal' },
    { value: 'upper', label: 'UPPER' },
    { value: 'lower', label: 'lower' },
  ],
};

/** Every distance token offers this: `{distance}`, `{unit}`, and the
 *  announcement's distance fact and distance bands reuse it. */
export const UNIT_DIM: Dimension = {
  name: 'Unit',
  match: (a) => parseUnit(a) !== null,
  options: () => [
    { value: '', label: 'Default' },
    { value: 'km', label: 'km' },
    { value: 'mi', label: 'miles' },
    { value: 'm', label: 'metres' },
    { value: 'nmi', label: 'nautical' },
  ],
};

export const DISTANCE_FORMAT_DIM: Dimension = {
  name: 'Format',
  match: (a) => isInt(a) || DISTANCE_MODES.includes(a.toLowerCase()),
  options: () => [
    { value: '', label: 'Smart' },
    { value: 'round', label: 'Whole' },
    { value: '1', label: '1 dp' },
    { value: '2', label: '2 dp' },
  ],
};

const THOUSANDS_DIM: Dimension = {
  name: 'Thousands',
  match: (a) => /^comma/i.test(a),
  options: () => [
    { value: '', label: 'Plain' },
    { value: 'comma', label: '1,234' },
  ],
};

const RANK_STYLE_DIM: Dimension = {
  name: 'Style',
  match: (a) => a.toLowerCase() === 'ordinal',
  options: () => [
    { value: '', label: '1, 2, 3' },
    { value: 'ordinal', label: '1st, 2nd' },
  ],
};

// ─── The variable registry (single source of truth) ──────────

interface Variable {
  /** Canonical token name (lowercase). */
  key: string;
  /** Other names that resolve to the same variable. */
  aliases?: string[];
  /** Palette chip label. */
  label: string;
  /** Palette hint; may depend on the scoring mode. */
  hint: (scorer: ScorerKind) => string;
  /** Modifier dimensions offered when a chip of this variable is selected. */
  dims?: Dimension[];
  /** Only offered in the round-announcement palette (needs `ctx.discordTags`),
   *  hidden from the leaderboard-export palette where tags aren't available. */
  announcementOnly?: boolean;
  render: (row: HostLeaderboardRow, args: string[], ctx: ExportContext) => string;
  /** Plain-English tooltip for a concrete token's args. */
  describe: (args: string[], scorer: ScorerKind) => string;
}

const VARIABLES: Variable[] = [
  {
    key: 'rank',
    label: 'Rank',
    hint: () => 'Finishing position (1, 2, 3…).',
    dims: [RANK_STYLE_DIM],
    render: (r, a) => (a[0]?.toLowerCase() === 'ordinal' ? ordinal(r.rank) : String(r.rank)),
    describe: (a) => (a.includes('ordinal') ? 'Finishing position, written 1st, 2nd, 3rd…' : 'Finishing position (1, 2, 3…).'),
  },
  {
    key: 'medal',
    label: 'Medal',
    hint: () => '🥇 🥈 🥉 for the podium, #4 onward after that.',
    render: (r) => medal(r.rank),
    describe: () => 'Medal — 🥇 🥈 🥉 for the podium, #4 onward after that.',
  },
  {
    key: 'name',
    label: 'Name',
    hint: () => 'Player, or “A + B” for a team. “Who” picks one contributing player.',
    dims: [WHO_DIM, CASE_DIM],
    render: (r, a) => renderName(pickName(r, a), a),
    describe: (a, scorer) => {
      const i = sourceIndex(a);
      const who =
        i !== null ? `The ${ordinalWord(i + 1)} contributing player` : scorer === 'midpoint' ? 'Both players (e.g. “A + B”)' : 'Player (or team) name';
      return `${who}${casePhrase(a)}.`;
    },
  },
  {
    key: 'mention',
    label: 'Mention',
    announcementOnly: true,
    hint: () => 'The player’s Discord @mention (from Setup) — real ping when a handle is set, otherwise @name. “Who” picks one contributing player.',
    dims: [WHO_DIM],
    render: (r, a, c) => {
      const name = pickName(r, a);
      return name ? discordMention(name, c.discordTags?.[name.toLowerCase()]) : '';
    },
    describe: (a) => {
      const i = sourceIndex(a);
      const who = i !== null ? `The ${ordinalWord(i + 1)} contributing player` : 'The player (or team)';
      return `${who}’s Discord @mention (from Setup) — a real ping when a handle is set, otherwise @name.`;
    },
  },
  {
    key: 'distance',
    aliases: ['dist'],
    label: 'Distance',
    hint: () => 'Distance to the target. Pick a unit and a number format.',
    dims: [UNIT_DIM, DISTANCE_FORMAT_DIM],
    render: (r, a, c) => renderDistance(r.distanceKm, a, c),
    describe: (a) => {
      const u = unitArg(a);
      const unit = u ? ` in ${UNIT_WORD[u]}` : '';
      const fmt = a.includes('round') || a.includes('rounded') ? ', rounded to a whole number' : precisionPhrase(a) || ' (smart precision)';
      return `Distance to the target${unit}${fmt}.`;
    },
  },
  {
    key: 'points',
    aliases: ['pts'],
    label: 'Points',
    hint: () => 'Score.',
    dims: [THOUSANDS_DIM],
    render: (r, a) => renderPoints(r.points, a),
    describe: (a) => (a.some((x) => /^comma/i.test(x)) ? 'Score, with thousands separators (1,234).' : 'Score.'),
  },
  {
    key: 'lat',
    aliases: ['latitude'],
    label: 'Latitude',
    hint: (scorer) => `Latitude of ${AGGREGATE_NOUN[scorer]}. “Point” picks a source coordinate behind it.`,
    dims: [POINT_DIM, DECIMALS_DIM],
    render: (r, a) => {
      const c = pickCoord(r, a);
      return c ? c.lat.toFixed(firstInt(a, 5)) : '';
    },
    describe: (a, scorer) => `Latitude of ${coordSubject(a, scorer)}${precisionPhrase(a)}.`,
  },
  {
    key: 'lng',
    aliases: ['long', 'lon', 'longitude'],
    label: 'Longitude',
    hint: (scorer) => `Longitude of ${AGGREGATE_NOUN[scorer]}. Also {long}. “Point” picks a source coordinate.`,
    dims: [POINT_DIM, DECIMALS_DIM],
    render: (r, a) => {
      const c = pickCoord(r, a);
      return c ? c.lng.toFixed(firstInt(a, 5)) : '';
    },
    describe: (a, scorer) => `Longitude of ${coordSubject(a, scorer)}${precisionPhrase(a)}.`,
  },
  {
    key: 'coords',
    label: 'Coords',
    hint: (scorer) => `“lat, long” for ${AGGREGATE_NOUN[scorer]}. “Point” picks a source coordinate behind it.`,
    dims: [POINT_DIM, DECIMALS_DIM],
    render: (r, a) => renderCoord(pickCoord(r, a), a),
    describe: (a, scorer) => `${capitalize(coordSubject(a, scorer))}, as “lat, long”${precisionPhrase(a)}.`,
  },
  {
    key: 'location',
    aliases: ['loc'],
    label: 'Location',
    hint: () => 'Reverse-geocoded place, when available.',
    render: (r, a) => renderName(r.location ?? '', a),
    describe: () => 'Reverse-geocoded place name, when available.',
  },
  {
    key: 'gmaps',
    aliases: ['maps', 'url'],
    label: 'Maps link',
    hint: (scorer) => `Google Maps URL for ${AGGREGATE_NOUN[scorer]}. “Point” picks a source coordinate.`,
    dims: [POINT_DIM],
    render: (r, a) => {
      const c = pickCoord(r, a);
      return c ? googleMapsUrl(c.lat, c.lng) : '';
    },
    describe: (a, scorer) => `Google Maps link to ${coordSubject(a, scorer)}.`,
  },
  {
    key: 'unit',
    label: 'Unit',
    hint: () => 'The distance unit label (km / mi): the unit of the {distance} in the same line, or the one you pick.',
    dims: [UNIT_DIM],
    render: (_r, a, c) => UNIT_LABEL[unitArg(a) ?? c.lineUnit ?? c.defaultUnit],
    describe: (a) => {
      const u = unitArg(a);
      return u
        ? `The label for ${UNIT_WORD[u]} (“${UNIT_LABEL[u]}”).`
        : 'The distance-unit label (km / mi): the unit of the {distance} in the same line, else your default unit.';
    },
  },
];

const VAR_BY_KEY = new Map<string, Variable>();
for (const v of VARIABLES) {
  VAR_BY_KEY.set(v.key, v);
  for (const alias of v.aliases ?? []) VAR_BY_KEY.set(alias, v);
}

// ─── Token parsing ───────────────────────────────────────────

/** `{name}` or `{name:mod:mod}` — letters only, so `\t` escapes aren't matched. */
const TOKEN = /\{([a-zA-Z]+)(:[^}]*)?\}/g;

/** Turn `\t` / `\n` / `\\` escape sequences into the real characters. */
function unescape(template: string): string {
  return template.replace(/\\([tn\\])/g, (_, c) => (c === 't' ? '\t' : c === 'n' ? '\n' : '\\'));
}

function splitArgs(raw: string | undefined): string[] {
  return raw
    ? raw
        .slice(1)
        .split(':')
        .map((s) => s.trim())
        .filter(Boolean)
    : [];
}

/** Split a token into its base name and colon args: `{coords:s1:4}` → `{ base:'coords', args:['s1','4'] }`. */
export function tokenParts(token: string): { base: string; args: string[] } {
  const m = token.match(/^\{([a-zA-Z]+)(:[^}]*)?\}$/);
  return m ? { base: m[1].toLowerCase(), args: splitArgs(m[2]) } : { base: '', args: [] };
}

/** Assemble a token from a base name and args. */
export function buildToken(base: string, args: string[]): string {
  return args.length ? `{${base}:${args.join(':')}}` : `{${base}}`;
}

// ─── Public API: rendering ───────────────────────────────────

export interface ExportFormat {
  /** Optional header line (literal text; only `{unit}` is substituted). */
  header: string;
  /** Per-row template. */
  row: string;
}

/** The unit the first unit-carrying `{distance}` of a template names, if any. */
function templateDistanceUnit(template: string): UnitKey | undefined {
  for (const m of template.matchAll(TOKEN)) {
    if (VAR_BY_KEY.get(m[1].toLowerCase())?.key !== 'distance') continue;
    const u = unitArg(splitArgs(m[2]));
    if (u) return u;
  }
  return undefined;
}

/** Render one row. Unknown tokens are left untouched so typos are visible. */
export function renderRow(template: string, row: HostLeaderboardRow, ctx: ExportContext): string {
  const lineCtx: ExportContext = { ...ctx, lineUnit: templateDistanceUnit(template) ?? ctx.lineUnit };
  return unescape(template).replace(TOKEN, (whole, name: string, rawArgs?: string) => {
    const v = VAR_BY_KEY.get(name.toLowerCase());
    return v ? v.render(row, splitArgs(rawArgs), lineCtx) : whole;
  });
}

/** Render the header line — literal text with `{unit}` (or `{unit:mi}`) filled
 *  in. A bare `{unit}` follows the row template's `{distance}` unit. */
export function renderHeader(header: string, ctx: ExportContext, rowTemplate = ''): string {
  const lineUnit = templateDistanceUnit(rowTemplate);
  return unescape(header).replace(/\{unit(:[^}]*)?\}/gi, (_, rawArgs?: string) => UNIT_LABEL[unitArg(splitArgs(rawArgs)) ?? lineUnit ?? ctx.defaultUnit]);
}

/** Full export: optional header followed by one rendered line per row. */
export function hostLeaderboardCustom(rows: HostLeaderboardRow[], format: ExportFormat, ctx: ExportContext = defaultExportContext()): string {
  const lines: string[] = [];
  if (format.header.trim()) lines.push(renderHeader(format.header, ctx, format.row));
  for (const row of rows) lines.push(renderRow(format.row, row, ctx));
  return lines.join('\n');
}

/** Whether a bare variable name (no braces) is a known variable or alias. */
export function isKnownVariable(name: string): boolean {
  return VAR_BY_KEY.has(name.toLowerCase());
}

/** Tokens in a template that don't match any known variable (for warnings). */
export function unknownTokens(template: string): string[] {
  const out: string[] = [];
  for (const match of unescape(template).matchAll(TOKEN)) {
    const name = match[1].toLowerCase();
    if (!VAR_BY_KEY.has(name) && !out.includes(match[0])) out.push(match[0]);
  }
  return out;
}

/** Pick a sensible filename + MIME type from the rendered output's delimiter. */
export function exportFileMeta(rendered: string): { ext: string; mime: string } {
  if (rendered.includes('\t')) return { ext: 'tsv', mime: 'text/tab-separated-values' };
  if (rendered.includes(',')) return { ext: 'csv', mime: 'text/csv' };
  return { ext: 'txt', mime: 'text/plain' };
}

/** The variable name inside a token: `{distance:mi:1}` → `distance`. */
export function baseVariableName(token: string): string {
  return token.match(/^\{([a-zA-Z]+)/)?.[1]?.toLowerCase() ?? '';
}

/** The column delimiter of rendered output, if it looks tabular. */
export function detectDelimiter(rendered: string): '\t' | ',' | '|' | null {
  if (rendered.includes('\t')) return '\t';
  if (rendered.includes(',')) return ',';
  if (rendered.includes('|')) return '|';
  return null;
}

// ─── Public API: modifier combining (for the editor) ─────────

/**
 * Apply a modifier group's option to a token. Drops any existing arg belonging
 * to that group (options within a group are mutually exclusive), then adds the
 * chosen value — `''` clears the group back to its default. Args from other
 * groups are left untouched, so groups combine freely.
 */
export function applyGroupOption(token: string, group: ModifierGroup, value: string): string {
  const { base, args } = tokenParts(token);
  const next = [...args];
  const idx = next.findIndex((a) => group.match(a));
  if (idx >= 0) {
    // Replace in place (keeps arg order stable) or drop it when clearing.
    if (value) next[idx] = value;
    else next.splice(idx, 1);
  } else if (value) {
    next.push(value);
  }
  return buildToken(base, next);
}

/** The arg a group currently has set on this token, or `''` when at its default. */
export function activeGroupValue(token: string, group: ModifierGroup): string {
  return tokenParts(token).args.find((a) => group.match(a)) ?? '';
}

/**
 * A plain-English sentence describing a token and the modifiers applied to it,
 * shown when a chip is hovered in the editor. The scoring mode tunes how the
 * scored point reads (closest submission vs. team midpoint). Resolves aliases
 * ({long} → lng).
 */
export function describeToken(token: string, scorer: ScorerKind = 'midpoint'): string {
  const { base, args } = tokenParts(token);
  const v = VAR_BY_KEY.get(base);
  return v ? v.describe(args, scorer) : 'Unknown variable — it will print literally.';
}

// ─── Public API: editor palette ──────────────────────────────

/** A modifier group as the editor consumes it — a dimension bound to a mode. */
export interface ModifierGroup {
  name: string;
  match: (arg: string) => boolean;
  options: ModifierOption[];
}

export interface ExportVariable {
  /** Token inserted when the chip is clicked. */
  token: string;
  label: string;
  hint: string;
  /** Modifier groups offered when the inserted chip is selected. */
  groups?: ModifierGroup[];
}

/**
 * The editor palette, projected from `VARIABLES` for the current scoring mode so
 * the source-picker and its default option ("Closest" / "Midpoint" / …) read
 * correctly. Announcement-only variables (e.g. `{mention}`) are hidden unless
 * `opts.announcement` is set, since leaderboard exports carry no Discord tags.
 */
export function exportVariables(scorer: ScorerKind, opts: { announcement?: boolean } = {}): ExportVariable[] {
  return VARIABLES.filter((v) => !v.announcementOnly || opts.announcement).map((v) => ({
    token: `{${v.key}}`,
    label: v.label,
    hint: v.hint(scorer),
    groups: v.dims?.map((d) => ({ name: d.name, match: d.match, options: d.options(scorer) })),
  }));
}

// ─── Separators, presets & samples (editor UI) ───────────────

/** Literal separators that are awkward to type (Tab) or worth one click. */
export const EXPORT_SEPARATORS: { token: string; label: string }[] = [
  { token: '\\t', label: 'Tab' },
  { token: '|', label: 'Pipe' },
  { token: ',', label: 'Comma' },
  { token: ' · ', label: 'Dot' },
  { token: ' — ', label: 'Dash' },
];

export interface ExportPreset {
  id: string;
  name: string;
  format: ExportFormat;
}

export const EXPORT_PRESETS: ExportPreset[] = [
  {
    id: 'tsv',
    name: 'Spreadsheet (TSV)',
    format: {
      header: 'Rank\\tName\\tDistance ({unit})\\tPoints\\tLatitude\\tLongitude\\tLocation',
      row: '{rank}\\t{name}\\t{distance}\\t{points}\\t{lat}\\t{lng}\\t{location}',
    },
  },
  {
    id: 'csv',
    name: 'CSV',
    format: {
      header: 'Rank,Name,Distance ({unit}),Points,Latitude,Longitude',
      row: '{rank},{name},{distance},{points},{lat},{lng}',
    },
  },
  {
    id: 'pipe',
    name: 'Pipe list',
    format: { header: '', row: '{rank}|{name}|{lat}|{lng}|{points}' },
  },
  {
    id: 'leaderboard',
    name: 'Ranked list',
    format: { header: '', row: '{medal} {name} — {distance} {unit} · {points} pts' },
  },
  {
    id: 'coords',
    name: 'Name + coords',
    format: { header: '', row: '{name}\\t{lat}, {lng}' },
  },
];

export const DEFAULT_EXPORT_FORMAT: ExportFormat = EXPORT_PRESETS[0].format;

/** A few realistic rows so the editor preview works before any thread is scored. */
export const SAMPLE_EXPORT_ROWS: HostLeaderboardRow[] = [
  {
    name: 'player-a + player-b',
    players: ['player-a', 'player-b'],
    playerIds: ['p-a', 'p-b'],
    coord: { lat: 44.7738, lng: -35.875 },
    sourceCoords: [
      { lat: 48.8584, lng: 2.2945 },
      { lat: 40.6892, lng: -74.0445 },
    ],
    distanceKm: 3.42,
    rank: 1,
    points: 8765,
    breakdown: [],
    imageUrls: [],
    location: '🌊 N. Atlantic',
  },
  {
    name: 'player-b',
    players: ['player-b'],
    playerIds: ['p-b'],
    coord: { lat: 40.6892, lng: -74.0445 },
    sourceCoords: [{ lat: 40.6892, lng: -74.0445 }],
    distanceKm: 51.8,
    rank: 2,
    points: 7012,
    breakdown: [],
    imageUrls: [],
    location: '🇺🇸 USA',
  },
  {
    name: 'player-c',
    players: ['player-c'],
    playerIds: ['p-c'],
    coord: { lat: -33.8568, lng: 151.2153 },
    sourceCoords: [{ lat: -33.8568, lng: 151.2153 }],
    distanceKm: 1240.6,
    rank: 3,
    points: 5430,
    breakdown: [],
    imageUrls: [],
    location: '🇦🇺 Australia',
  },
];
