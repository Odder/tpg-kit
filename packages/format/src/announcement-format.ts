/**
 * The announcement template vocabulary, defined ONCE — the editor palette,
 * chip tooltips and unknown-token warnings all derive from this registry
 * (mirroring the leaderboard export's VARIABLES registry). Add new
 * announcement tokens here only; the renderer lives in formatters.ts.
 */

import type { GeneratedTarget } from '@tpg-kit/targets';

/** The flags a registry entry may declare: names in the app's flag registry, which does the reading. */
export type AnnouncementFlag = 'fairDraw';

export interface AnnouncementFormatOption {
  /** The token's `:arg` — '' is the default form (`{end}`). */
  value: string;
  label: string;
}

export interface AnnouncementVariable {
  /** Raw token, e.g. "{coords}". */
  token: string;
  /** Palette button label. */
  label: string;
  /** Plain-English tooltip. */
  hint: string;
  /** Palette grouping heading (variables of a group render together). */
  group?: string;
  /** Only meaningful for line rounds (the {…2} second-endpoint family). */
  lineOnly?: boolean;
  /** Kept known (so old templates don't warn) but not shown in the palette. */
  hidden?: boolean;
  /**
   * Belongs to a flagged feature (the app's flag registry): the token keeps rendering —
   * templates that already use it must not start warning — but the palette only
   * offers it while that flag is on.
   */
  flag?: AnnouncementFlag;
  /** Either/or format choices — clicking the chip shows these (sets the `:arg`). */
  formats?: AnnouncementFormatOption[];
}

/** Variables usable in the message body — grouped so the palette reads by intent. */
export const MESSAGE_VARIABLES: AnnouncementVariable[] = [
  // ── This round ──
  {
    token: '{targets}',
    label: 'targets',
    hint: 'The target list — one per-target line for every generated target. Click the chip to style its line.',
    group: 'This round',
  },
  { token: '{round}', label: 'round #', hint: 'The round number — the live round from Rounds, or the next one if none is running.', group: 'This round' },
  {
    token: '{end}',
    label: 'round end',
    group: 'This round',
    hint: "When the round ends — a Discord timestamp shown in each reader's own timezone. Click the chip to pick a format; set the time next to the announcement.",
    formats: [
      { value: '', label: 'date & time' },
      { value: 'relative', label: 'relative ("in 2 days")' },
      { value: 'date', label: 'date' },
      { value: 'time', label: 'time' },
      { value: 'full', label: 'weekday + date & time' },
    ],
  },
  { token: '{count}', label: 'count', hint: 'How many targets were generated.', group: 'This round' },
  { token: '{maplink}', label: 'map link', hint: mapLinkHint(), group: 'This round' },

  // ── Reminders ──
  {
    token: '{missing}',
    label: 'missing players',
    group: 'Reminders',
    hint: "Everyone on the roster who hasn't submitted this round yet — perfect for a reminder. Players opted out of pings (Setup) are never listed. @mentions use each player's Discord handle from Setup when set. Click the chip to narrow it to recent participants or change how it renders.",
    formats: [
      { value: '', label: '@mentions' },
      { value: 'names', label: 'names, comma-separated' },
      { value: 'list', label: 'bullet list' },
      { value: 'played:1', label: 'only who played last round' },
    ],
  },
  {
    token: '{missingCount}',
    label: 'missing count',
    group: 'Reminders',
    hint: "How many roster players haven't submitted yet. A plain aggregate — it counts everyone missing, including players opted out of pings (who {missing} never lists). Click the chip to narrow it to recent participants.",
    formats: [
      { value: '', label: 'everyone missing' },
      { value: 'played:1', label: 'only who played last round' },
    ],
  },

  // ── Results ──
  {
    token: '{results}',
    label: 'results',
    group: 'Results',
    hint: "The round's finishers. Click the chip to choose who's included — everyone, top/bottom N, a place or range of places, a distance or points band — and how they render (one per line, or an inline fact like an @mention for the winner). Ties share a place, so a place can list several players.",
    formats: [
      { value: '', label: 'everyone' },
      { value: 'top:3', label: 'top 3' },
      { value: 'place:1:mention', label: 'winner (@mention)' },
      { value: 'bottom:2', label: 'bottom 2' },
      { value: 'places:2-5', label: 'places 2–5' },
      { value: 'within:5', label: 'within 5 (distance)' },
      { value: 'beyond:5', label: 'beyond 5 (distance)' },
      { value: 'points:4000', label: '4000+ points' },
    ],
  },
  {
    token: '{resultCount}',
    label: 'result count',
    group: 'Results',
    hint: 'How many finishers match the same range as {results} (e.g. "these 10 players got a 5K").',
    formats: [
      { value: '', label: 'everyone' },
      { value: 'top:3', label: 'top 3' },
      { value: 'within:5', label: 'within 5 (distance)' },
      { value: 'points:4000', label: '4000+ points' },
    ],
  },
  // Back-compat shorthands for {results}, kept known so old templates don't warn.
  {
    token: '{winner}',
    label: 'winner',
    group: 'Results',
    hidden: true,
    hint: 'Shorthand for {results:place:1} — 1st place. Click the chip to pick the fact.',
    formats: [
      { value: '', label: 'name' },
      { value: 'mention', label: 'tag (@mention)' },
      { value: 'distance', label: 'distance' },
      { value: 'points', label: 'points' },
      { value: 'coords', label: 'coords' },
      { value: 'location', label: 'location' },
      { value: 'maps', label: 'map link' },
    ],
  },
  { token: '{podium}', label: 'podium', group: 'Results', hidden: true, hint: 'Shorthand for {results:top:3} — the top 3, each on its own line.' },

  // ── Links ──
  {
    token: '{leaderboard}',
    label: 'leaderboard',
    hint: 'Link to the public leaderboard — fills in once the competition is published (Leaderboard → Publish).',
    group: 'Links',
  },
  { token: '{verify}', label: 'verify link', hint: 'The Fair Draw verify link — fills in once the round is committed.', group: 'Links', flag: 'fairDraw' },
];

/** Variables usable in the per-result line — the leaderboard export vocabulary
 *  ({rank} {medal} {name} {distance} {points} {coords} …). Defined in and
 *  validated by `export-format.ts`; the announcement editor drives that field
 *  with the export registry directly, so there's no parallel list here. */

/** Variables usable in the per-target line (rendered into {targets}). */
export const TARGET_VARIABLES: AnnouncementVariable[] = [
  { token: '{i}', label: '#', hint: 'The target number (1, 2, 3…).', group: 'Target' },
  { token: '{coords}', label: 'coords', hint: 'The coordinate as "lat, lng" (6 decimals).', group: 'Target' },
  { token: '{gmaps}', label: 'gmaps', hint: 'Google Maps link for the coordinate. Wrap it in <angle brackets> to stop Discord embedding it.', group: 'Target' },
  { token: '{pluscode}', label: 'plus code', hint: 'The coordinate as a Google plus code.', group: 'Target' },
  { token: '{pluscodeurl}', label: 'plus code link', hint: 'plus.codes link for the coordinate.', group: 'Target' },
  { token: '{lat}', label: 'lat', hint: 'Latitude alone (6 decimals).', group: 'Target' },
  { token: '{lng}', label: 'lng', hint: 'Longitude alone (6 decimals).', group: 'Target' },
  { token: '{coords2}', label: 'coords 2', hint: 'Line rounds: the second endpoint as "lat, lng".', lineOnly: true, group: 'Second endpoint' },
  { token: '{gmaps2}', label: 'gmaps 2', hint: 'Line rounds: Google Maps link for the second endpoint.', lineOnly: true, group: 'Second endpoint' },
  { token: '{pluscode2}', label: 'plus code 2', hint: 'Line rounds: the second endpoint as a plus code.', lineOnly: true, group: 'Second endpoint' },
  {
    token: '{pluscodeurl2}',
    label: 'plus code link 2',
    hint: 'Line rounds: plus.codes link for the second endpoint.',
    lineOnly: true,
    group: 'Second endpoint',
  },
  { token: '{lat2}', label: 'lat 2', hint: 'Line rounds: latitude of the second endpoint.', lineOnly: true, group: 'Second endpoint' },
  { token: '{lng2}', label: 'lng 2', hint: 'Line rounds: longitude of the second endpoint.', lineOnly: true, group: 'Second endpoint' },
];

/**
 * {maplink}'s hint, naming the address its link goes to (`siteUrl`'s host: the site's, D60);
 * without one, none (the registry's).
 */
function mapLinkHint(siteUrl?: string | null): string {
  const host = siteUrl ? new URL(siteUrl).host : null;
  return `One link that shows every target on the map${host ? ` (${host})` : ''}. Auto-shortened when it covers more than one target.`;
}

/** A palette on a site (`siteUrl`, what the links start with): its {maplink} hint names that address. */
export function paletteOnSite(palette: AnnouncementVariable[], siteUrl?: string | null): AnnouncementVariable[] {
  return palette.map((v) => (v.token === '{maplink}' ? { ...v, hint: mapLinkHint(siteUrl) } : v));
}

const ALL_VARIABLES = [...MESSAGE_VARIABLES, ...TARGET_VARIABLES];
// Known by base name — "{end:relative}" and "{end}" are both the variable "end".
const KNOWN = new Set(ALL_VARIABLES.map((v) => v.token.slice(1, -1).split(':')[0]));

/** Whether `name` (no braces, no :arg) is an announcement variable — either scope. */
export function isAnnouncementVariable(name: string): boolean {
  return KNOWN.has(name);
}

/** The base name of a raw token: "{end:date}" → "end". */
function tokenName(raw: string): string {
  return raw.slice(1).split(/[:}]/)[0];
}

/** The registry entry behind a raw token (by base name), or null. */
export function announcementVariableFor(raw: string): AnnouncementVariable | null {
  const name = tokenName(raw);
  return ALL_VARIABLES.find((v) => tokenName(v.token) === name) ?? null;
}

/** The token's current format arg: "{end:date}" → "date", "{end}" → "". */
export function announcementFormatValue(raw: string): string {
  const inner = raw.slice(1, -1);
  const i = inner.indexOf(':');
  return i < 0 ? '' : inner.slice(i + 1);
}

/** Rebuild a token with a chosen format: ("{end:date}", "relative") → "{end:relative}". */
export function applyAnnouncementFormat(raw: string, value: string): string {
  const name = tokenName(raw);
  return value ? `{${name}:${value}}` : `{${name}}`;
}

/** Plain-English tooltip for a known announcement token like "{coords}" or "{end:date}"; on a site (`siteUrl`), {maplink}'s names its address. */
export function describeAnnouncementToken(raw: string, siteUrl?: string | null): string {
  const found = announcementVariableFor(raw);
  if (!found) return raw;
  const v = siteUrl ? paletteOnSite([found], siteUrl)[0] : found;
  const arg = announcementFormatValue(raw);
  const fmt = v.formats?.find((f) => f.value === arg);
  return arg && fmt ? `${v.hint} Format: ${fmt.label}.` : v.hint;
}

/** Tokens in an announcement that match no known variable (they print literally). */
export function unknownAnnouncementTokens(template: string, targetLine: string): string[] {
  const out = new Set<string>();
  for (const text of [template, targetLine]) {
    for (const m of text.matchAll(/\{(\w+)(?::[^}]*)?\}/g)) {
      if (!KNOWN.has(m[1])) out.add(m[0]);
    }
  }
  return [...out];
}

/** Discord markdown snippets for the formatting toolbar. */
export const DISCORD_SNIPPETS: { label: string; before: string; after: string; hint: string }[] = [
  { label: 'B', before: '**', after: '**', hint: 'Bold — **text**' },
  { label: 'I', before: '*', after: '*', hint: 'Italic — *text*' },
  { label: 'U', before: '__', after: '__', hint: 'Underline — __text__' },
  { label: 'S', before: '~~', after: '~~', hint: 'Strikethrough — ~~text~~' },
  { label: '</>', before: '`', after: '`', hint: 'Inline code — `text` (great for coordinates)' },
  { label: 'H1', before: '# ', after: '', hint: 'Big heading — start the line with "# "' },
  { label: '<link>', before: '<', after: '>', hint: "Angle-bracket a link so Discord doesn't embed a preview" },
];

/** Sample targets for previewing a template before a round is generated. */
export const SAMPLE_POINT_TARGETS: GeneratedTarget[] = [
  { coord: { lat: 48.8584, lng: 2.2945 }, location: '🇫🇷 France' },
  { coord: { lat: -33.8568, lng: 151.2153 }, location: '🇦🇺 Australia' },
];

export const SAMPLE_LINE_TARGETS: GeneratedTarget[] = [
  {
    coord: { lat: 48.8584, lng: 2.2945 },
    lineEnd: { lat: 41.8902, lng: 12.4922 },
    location: '🇫🇷 France',
    lineEndLocation: '🇮🇹 Italy',
  },
  {
    coord: { lat: 35.6586, lng: 139.7454 },
    lineEnd: { lat: -33.8568, lng: 151.2153 },
    location: '🇯🇵 Japan',
    lineEndLocation: '🇦🇺 Australia',
  },
];

export const SAMPLE_CIRCLE_TARGETS: GeneratedTarget[] = [
  { coord: { lat: 48.8584, lng: 2.2945 }, radius: 500, location: '🇫🇷 France' },
  { coord: { lat: -33.8568, lng: 151.2153 }, radius: 500, location: '🇦🇺 Australia' },
];

/** Sample targets matching the current target mode. */
export function sampleTargetsFor(mode: 'point' | 'line' | 'circle'): GeneratedTarget[] {
  return mode === 'line' ? SAMPLE_LINE_TARGETS : mode === 'circle' ? SAMPLE_CIRCLE_TARGETS : SAMPLE_POINT_TARGETS;
}
