/**
 * A tiny YAML dialect for exporting/importing a host Context's settings.
 *
 * Structure is real YAML (2-space indented maps, `- ` sequences), but every
 * scalar string is emitted JSON-quoted. That sidesteps the hard parts of YAML
 * (multiline strings, escaping, quoting rules): a template with newlines just
 * becomes `template: "line1\nline2"`, and parsing a string is JSON.parse. Bare
 * tokens are only numbers, booleans, null, `[]` and `{}`.
 */

import { isDistanceUnit } from '@tpg-kit/base';
import { normalizeHexColor } from './context-meta';
import { normalizeFiveKMeters } from './five-k';
import type { HostConfig, HostPlayer, HostRound, HostTeam, ParsedThreadMessage, PublishedLeaderboard } from './types';

const isScalar = (v: unknown): boolean => v === null || typeof v !== 'object';

function scalar(v: unknown): string {
  if (v === null || v === undefined) return 'null';
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  return JSON.stringify(String(v));
}

/** Text to place after `key:` or `- ` — inline scalar, or a newline + block. */
function emitValue(value: unknown, indent: number): string {
  if (isScalar(value)) return ' ' + scalar(value);
  if (Array.isArray(value)) {
    if (value.length === 0) return ' []';
    return '\n' + value.map((item) => emitSeqItem(item, indent)).join('\n');
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj);
  if (keys.length === 0) return ' {}';
  return '\n' + keys.map((k) => '  '.repeat(indent) + k + ':' + emitValue(obj[k], indent + 1)).join('\n');
}

function emitSeqItem(item: unknown, indent: number): string {
  const pad = '  '.repeat(indent);
  if (isScalar(item)) return pad + '- ' + scalar(item);
  // Object/array item: emit its block, then graft the first line onto "- ".
  const lines = emitValue(item, indent + 1)
    .replace(/^\n/, '')
    .split('\n');
  const inner = '  '.repeat(indent + 1).length;
  return [pad + '- ' + lines[0].slice(inner), ...lines.slice(1)].join('\n');
}

export function toYaml(value: unknown): string {
  // Top level is always a map here; strip the leading newline emitValue adds.
  return emitValue(value, 0).replace(/^\n/, '');
}

// ─── Parsing ─────────────────────────────────────────────────

function parseScalar(s: string): unknown {
  if (s === 'null') return null;
  if (s === 'true') return true;
  if (s === 'false') return false;
  if (s === '[]') return [];
  if (s === '{}') return {};
  if (s.startsWith('"')) return JSON.parse(s);
  const n = Number(s);
  return s !== '' && !Number.isNaN(n) ? n : s;
}

export function fromYaml(text: string): unknown {
  const lines = text.split('\n').filter((l) => l.trim() !== '' && !l.trimStart().startsWith('#'));
  let pos = 0;
  const indentOf = (line: string) => line.match(/^ */)![0].length;

  function parseBlock(indent: number): unknown {
    return lines[pos].slice(indent).startsWith('- ') ? parseSeq(indent) : parseMap(indent);
  }

  function parseMap(indent: number): Record<string, unknown> {
    const obj: Record<string, unknown> = {};
    while (pos < lines.length && indentOf(lines[pos]) === indent && !lines[pos].slice(indent).startsWith('- ')) {
      const line = lines[pos].slice(indent);
      const ci = line.indexOf(':');
      const key = line.slice(0, ci).trim();
      const rest = line.slice(ci + 1).trim();
      pos++;
      if (rest === '') {
        obj[key] = pos < lines.length && indentOf(lines[pos]) > indent ? parseBlock(indentOf(lines[pos])) : null;
      } else {
        obj[key] = parseScalar(rest);
      }
    }
    return obj;
  }

  function parseSeq(indent: number): unknown[] {
    const arr: unknown[] = [];
    while (pos < lines.length && indentOf(lines[pos]) === indent && lines[pos].slice(indent).startsWith('- ')) {
      const after = lines[pos].slice(indent + 2);
      // A map item ("- key: …") vs a scalar item ("- 5" / "- \"text\"").
      if (after.includes(':') && !after.trimStart().startsWith('"')) {
        lines[pos] = ' '.repeat(indent + 2) + after; // drop the dash, reparse as a map
        arr.push(parseMap(indent + 2));
      } else {
        pos++;
        arr.push(parseScalar(after.trim()));
      }
    }
    return arr;
  }

  return parseBlock(indentOf(lines[pos]));
}

// ─── Context <-> YAML ────────────────────────────────────────
//
// This is the context backup format: EVERYTHING a competition needs to
// round-trip exactly lives here — settings, roster, round history, live
// submissions, fair-draw state and the published-board pointer. The cloud
// backup (lib/host/backup) hashes this exact string as its dirty check, so
// export → import → export must be byte-identical.

/** Every player id this context references (teams + live submissions +
 *  round snapshots + outcomes). */
function referencedPlayerIds(ctx: HostConfig): Set<string> {
  const ids = new Set<string>();
  const addTeams = (teams?: HostTeam[]) => teams?.forEach((t) => t.memberIds.forEach((id) => id && ids.add(id)));
  addTeams(ctx.teams);
  for (const m of ctx.threadMessages ?? []) for (const e of m.entries) if (e.playerId) ids.add(e.playerId);
  for (const r of ctx.rounds ?? []) {
    addTeams(r.snapshot?.teams);
    for (const m of r.snapshot?.threadMessages ?? []) for (const e of m.entries) if (e.playerId) ids.add(e.playerId);
    for (const row of r.outcome?.rows ?? []) for (const id of row.playerIds ?? []) ids.add(id);
  }
  return ids;
}

/**
 * A board's pointer, as a file holds it. The salt stays in the browser: with it, anyone holding the
 * file could test a member's Discord id against the board's hashed ids. A restored context has
 * none, so its next publish mints a new one and replaces the whole board's ids at once.
 */
function pointerForFile({ salt: _salt, ...pointer }: PublishedLeaderboard): Omit<PublishedLeaderboard, 'salt'> {
  return pointer;
}

const maskMentions = (text: string): string => text.replace(/<@!?\d+>/g, '@someone');

/**
 * A bot row, as a file holds it. The bot hands over a post's text as Discord wrote it, so a
 * mention in it is someone's Discord id. Nothing a pasted row holds came that way. Masking again
 * changes nothing, so export → import → export stays byte-identical.
 */
function rowForFile(row: ParsedThreadMessage): ParsedThreadMessage {
  if (row.source !== 'bot') return row;
  return { ...row, body: maskMentions(row.body), entries: row.entries.map((entry) => ({ ...entry, sourceLine: maskMentions(entry.sourceLine) })) };
}

/** A round's stored posts, as a file holds them. Absent stays absent, so nothing else about the file moves. */
function roundForFile(round: HostRound): HostRound {
  const messages = round.snapshot?.threadMessages;
  return messages ? { ...round, snapshot: { ...round.snapshot, threadMessages: messages.map(rowForFile) } } : round;
}

export function contextToYaml(ctx: HostConfig, registry: readonly HostPlayer[] = []): string {
  // Identity is global, so teams reference players by id. Embed just the
  // referenced player rows (id + nickname/username/aliases/discord) so importing
  // this file on another browser reconstitutes those names, not raw ids.
  const referenced = referencedPlayerIds(ctx);
  // A Discord id is what makes a real ping, a file may get passed around, and the
  // next post from the bot brings it back. So it stays out, and hashes don't move.
  const players = registry.filter((p) => referenced.has(p.id)).map(({ discordUserId: _id, ...p }) => p);
  const settings = {
    context: ctx.name,
    generation: ctx.generation,
    generators: ctx.generators ?? [],
    selectedGeneratorId: ctx.selectedGeneratorId ?? null,
    message: ctx.message,
    scoring: ctx.scoring,
    export: ctx.exportFormat ?? { header: '', row: '' },
    targets: ctx.targets ?? [],
    targetMode: ctx.targetMode ?? 'point',
    circleRadius: ctx.circleRadius ?? 500,
    // Live (current-round) submissions. The round snapshot in `rounds` only
    // catches up when the round is locked or navigated away from, so this is
    // what makes a mid-round export/backup exact.
    threadMessages: (ctx.threadMessages ?? []).map(rowForFile),
    submissionNameKind: ctx.submissionNameKind ?? 'nickname',
    lockRoster: ctx.lockRoster ?? false,
    pings: { defaultOptIn: ctx.pings?.defaultOptIn !== false, overrides: ctx.pings?.overrides ?? {} },
    teams: ctx.teams ?? [],
    players,
    // Competition: the format plus the full round history (each round carries
    // its own snapshot + results), so a shared file round-trips a whole comp.
    format: ctx.format ?? { mode: 'standard' },
    roundDefaults: ctx.roundDefaults ?? {},
    // Only when the season doesn't start at round 1 — the default stays absent
    // so pre-existing exports (and their backup hashes) are untouched.
    ...(ctx.firstRoundNumber && ctx.firstRoundNumber > 1 ? { firstRoundNumber: ctx.firstRoundNumber } : {}),
    rounds: (ctx.rounds ?? []).map(roundForFile),
    currentRoundId: ctx.currentRoundId ?? null,
    // Current round's live fair-draw buffer (locked rounds carry their own
    // copy inside their snapshot).
    fairDraw: ctx.fairDraw ?? null,
    // Only when set, so an unlinked context's export (and backup hash) is untouched.
    ...(ctx.botLink ? { botLink: ctx.botLink } : {}),
    // Game colour + hidden board pages — only when set, so the defaults keep
    // pre-existing exports (and their backup hashes) untouched.
    ...(ctx.accentColor ? { accentColor: ctx.accentColor } : {}),
    ...(ctx.hiddenBoardTabs?.length ? { hiddenBoardTabs: ctx.hiddenBoardTabs } : {}),
    ...(ctx.fiveKMeters ? { fiveKMeters: ctx.fiveKMeters } : {}),
    ...(ctx.distanceUnit ? { distanceUnit: ctx.distanceUnit } : {}),
    // The board's season / Discord / rules metadata — only when set, same as
    // above. (These were missing for a while, so a backup restore wiped them.)
    ...(typeof ctx.season === 'number' ? { season: ctx.season } : {}),
    ...(ctx.discordServer ? { discordServer: ctx.discordServer } : {}),
    ...(ctx.discordThreadUrl ? { discordThreadUrl: ctx.discordThreadUrl } : {}),
    ...(parseRules(ctx.rules) ? { rules: parseRules(ctx.rules)! } : {}),
    published: ctx.published ? pointerForFile(ctx.published) : null,
  };
  return '# TPG Host context — settings + teams + competition rounds\n' + toYaml(settings) + '\n';
}

/** The player registry rows embedded in an exported context (for import merge). */
export function contextPlayersFromYaml(text: string): HostPlayer[] {
  try {
    const o = fromYaml(text) as Record<string, any>;
    const list = Array.isArray(o?.players) ? o.players : [];
    return list.filter((p: any): p is HostPlayer => p && typeof p.id === 'string' && p.id);
  } catch {
    return [];
  }
}

/** Imported ping consent, normalized — the all-default shape parses to absent. */
function parsePings(raw: unknown): HostConfig['pings'] {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const o = raw as { defaultOptIn?: unknown; overrides?: unknown };
  const defaultOptIn = o.defaultOptIn !== false;
  const overrides = o.overrides && typeof o.overrides === 'object' && !Array.isArray(o.overrides) ? (o.overrides as Record<string, boolean>) : {};
  if (defaultOptIn && Object.keys(overrides).length === 0) return undefined;
  return { defaultOptIn, overrides };
}

/** Imported competition rules: only a known mode with its own field survives. */
function parseRules(raw: unknown): HostConfig['rules'] {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const o = raw as { mode?: unknown; markdown?: unknown; gdocUrl?: unknown };
  if (o.mode !== 'markdown' && o.mode !== 'gdoc') return undefined;
  return {
    mode: o.mode,
    ...(typeof o.markdown === 'string' ? { markdown: o.markdown } : {}),
    ...(typeof o.gdocUrl === 'string' ? { gdocUrl: o.gdocUrl } : {}),
  };
}

/** Parse an exported context. Returns a context (id blank — caller assigns) or null. */
export function contextFromYaml(text: string): HostConfig | null {
  try {
    const o = fromYaml(text) as Record<string, any>;
    if (!o || typeof o !== 'object' || !o.generation || !o.scoring) return null;
    return {
      id: '',
      name: typeof o.context === 'string' ? o.context : 'Imported context',
      generation: o.generation,
      generators: Array.isArray(o.generators) && o.generators.length > 0 ? o.generators : undefined,
      selectedGeneratorId: typeof o.selectedGeneratorId === 'string' ? o.selectedGeneratorId : undefined,
      message: o.message ?? { template: '', targetLine: '', coordPrecision: 5 },
      scoring: o.scoring,
      exportFormat: o.export && typeof o.export.row === 'string' ? o.export : undefined,
      targets: Array.isArray(o.targets) ? o.targets : [{ input: '', lineEndInput: '' }],
      targetMode: o.targetMode ?? 'point',
      circleRadius: typeof o.circleRadius === 'number' ? o.circleRadius : 500,
      threadMessages: Array.isArray(o.threadMessages) ? o.threadMessages : [],
      submissionNameKind: o.submissionNameKind === 'username' ? 'username' : 'nickname',
      lockRoster: o.lockRoster === true,
      // "Everyone opted in" (the default) canonicalizes back to an absent field,
      // so a context that never touched pings restores exactly as it was.
      pings: parsePings(o.pings),
      teams: Array.isArray(o.teams) ? o.teams : [],
      format: o.format && typeof o.format.mode === 'string' ? o.format : undefined,
      roundDefaults: o.roundDefaults && typeof o.roundDefaults === 'object' && Object.keys(o.roundDefaults).length > 0 ? o.roundDefaults : undefined,
      // Round-1 numbering canonicalizes back to an absent field (mirrors export).
      ...(typeof o.firstRoundNumber === 'number' && o.firstRoundNumber > 1 ? { firstRoundNumber: Math.floor(o.firstRoundNumber) } : {}),
      rounds: Array.isArray(o.rounds) ? o.rounds : undefined,
      currentRoundId: typeof o.currentRoundId === 'string' ? o.currentRoundId : undefined,
      ...(o.botLink && typeof o.botLink === 'object' && !Array.isArray(o.botLink) ? { botLink: o.botLink } : {}),
      ...(o.fairDraw && typeof o.fairDraw === 'object' && !Array.isArray(o.fairDraw) ? { fairDraw: o.fairDraw } : {}),
      // Empty/invalid canonicalizes back to absent (mirrors export).
      ...(normalizeHexColor(o.accentColor) ? { accentColor: normalizeHexColor(o.accentColor)! } : {}),
      ...(Array.isArray(o.hiddenBoardTabs) && o.hiddenBoardTabs.some((t: unknown) => typeof t === 'string')
        ? { hiddenBoardTabs: o.hiddenBoardTabs.filter((t: unknown): t is string => typeof t === 'string') }
        : {}),
      ...(normalizeFiveKMeters(o.fiveKMeters) ? { fiveKMeters: normalizeFiveKMeters(o.fiveKMeters)! } : {}),
      ...(isDistanceUnit(o.distanceUnit) && o.distanceUnit !== 'km' ? { distanceUnit: o.distanceUnit } : {}),
      ...(typeof o.season === 'number' && Number.isFinite(o.season) ? { season: o.season } : {}),
      ...(typeof o.discordServer === 'string' && o.discordServer ? { discordServer: o.discordServer } : {}),
      ...(typeof o.discordThreadUrl === 'string' && o.discordThreadUrl ? { discordThreadUrl: o.discordThreadUrl } : {}),
      ...(parseRules(o.rules) ? { rules: parseRules(o.rules)! } : {}),
      // An older file may still have a salt on it: that one never comes back.
      ...(o.published && typeof o.published === 'object' && typeof o.published.slug === 'string' ? { published: pointerForFile(o.published) } : {}),
    };
  } catch {
    return null;
  }
}
