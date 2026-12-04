/**
 * Discord thread parsing for the Host → Submissions tool.
 *
 * Two input flavors:
 * - Plain text (Ctrl+C in the Discord client) — usernames, timestamps and an
 *   "Image" placeholder line per attachment.
 * - HTML (copy from Discord in the browser) — same content but with the real
 *   <img> attachment URLs, so the host can see the actual screenshots.
 *
 * Coordinates are attributed per line: a line's coordinate belongs to the
 *   message author unless the line @mentions someone (midpoint mode, where one
 *   player posts for both teammates) — then the first coordinate on (or right
 *   below) the mention line belongs to the mentioned player.
 */

import { extractCoordinates, withoutUrls } from '@tpg-kit/geo';
import { cleanUsername } from './discord-parser';
import { uid } from '@tpg-kit/base';
import type { Coordinate } from '@tpg-kit/base';
import type { ParsedThreadMessage, SubmissionEntry, ThreadMessage } from './thread-types';

// ─── Plain-text parsing ──────────────────────────────────────
//
// Discord's two chat layouts copy differently:
// - Cozy (default):  "Username — Today at 2:47 PM" header line, body below.
// - Compact:         "[2:47 PM]Username" — the bracketed time comes FIRST
//   (the [ ] are literal text in Discord's markup), the username after it,
//   and the body either inline on the same line or on the following lines.
//   Depending on client/selection the time can also land on its own line
//   with the username on the next one.

/**
 * Does the text after "Username — " look like a Discord timestamp?
 * Covers "Today at 2:47 PM", "Yesterday at 14:47", "2:47 PM",
 * "6/11/26, 2:47 PM", "06/11/2026 2:47 PM".
 */
const TIMESTAMP_PATTERN = /^(?:Today|Yesterday|[A-Z][a-z]{2,8} \d{1,2}|\d{1,2}[./]\d{1,2}[./]\d{2,4})?(?:,?\s*(?:at\s+)?)?\d{1,2}[:.]\d{2}(?:\s*[AP]M)?$/i;

/** Compact-mode header: a bracketed time at line start, e.g. "[2:47 PM]" / "[14:47]". */
const COMPACT_TIME = /^\[(\d{1,2}[:.]\d{2}(?::\d{2})?(?:\s*[AP]M)?)\]\s*(.*)$/i;

/**
 * Where a compact header's inline body starts after the username: a
 * coordinate (decimal, degree or plus code form), a URL, or an @mention. Display
 * names can contain spaces, so this is the same class of heuristic the mention
 * parser uses — the grounding UI lets the host correct stragglers.
 */
const INLINE_BODY_START = /[-+]?\d{1,3}(?:[.,]\d|\s*°)|[2-9CFGHJMPQRVWX]{8}\+|https?:\/\/|\s@/;

/** A detected message header, in any copy flavor. */
interface ThreadHeader {
  username: string;
  timestamp: string;
  /** Compact mode: body text that shared the header line. */
  inlineBody?: string;
}

function splitHeader(line: string): ThreadHeader | null {
  // Discord renders "Username — timestamp" with an em dash.
  const sep = line.lastIndexOf(' — ');
  if (sep <= 0) return null;
  const username = line.slice(0, sep).trim();
  const timestamp = line.slice(sep + 3).trim();
  if (!username || username.length > 80) return null;
  if (!TIMESTAMP_PATTERN.test(timestamp)) return null;
  return { username: cleanUsername(username), timestamp };
}

/** Compact "[time]Username[ inline body]" on one line ('' rest = time-only line). */
function splitCompactHeader(line: string): (ThreadHeader & { timeOnly?: boolean }) | null {
  const m = line.match(COMPACT_TIME);
  if (!m) return null;
  const timestamp = m[1];
  const rest = m[2].trim();
  if (!rest) return { username: '', timestamp, timeOnly: true };
  const body = INLINE_BODY_START.exec(rest);
  if (body?.index === 0) return null; // "[2:47 PM]48.85, 2.29" — no username here
  const username = (body ? rest.slice(0, body.index) : rest).trim();
  if (!username || username.length > 80) return null;
  return {
    username: cleanUsername(username),
    timestamp,
    inlineBody: body ? rest.slice(body.index) : undefined,
  };
}

/** Standalone attachment placeholder lines in a plain-text copy. */
function isImageLine(line: string): boolean {
  const t = line.trim();
  return /^Image$/i.test(t) || /^\S+\.(png|jpe?g|webp|gif|bmp)$/i.test(t);
}

export function parseThreadText(text: string): ThreadMessage[] {
  const lines = text.split('\n');
  const messages: ThreadMessage[] = [];
  let current: ThreadMessage | null = null;
  const bodyLines: string[] = [];
  /** A compact time on its own line — the username should be the next line. */
  let pendingTime: string | null = null;

  const flush = () => {
    if (current) {
      current.body = bodyLines.join('\n').trim();
      current.hasImageIndicator = bodyLines.some(isImageLine);
      messages.push(current);
    }
    bodyLines.length = 0;
  };

  const start = (username: string, timestamp: string, inlineBody?: string) => {
    flush();
    current = { username, timestamp, body: '', imageUrls: [], hasImageIndicator: false };
    if (inlineBody) bodyLines.push(inlineBody);
  };

  for (const line of lines) {
    const cozy = splitHeader(line);
    const compact = cozy ? null : splitCompactHeader(line);

    // "[2:47 PM]" alone, username on the next line (compact, split across lines).
    if (pendingTime !== null) {
      const time = pendingTime;
      pendingTime = null;
      const name = line.trim();
      const looksLikeBody = INLINE_BODY_START.exec(name)?.index === 0;
      if (!cozy && !compact && name && name.length <= 80 && !isImageLine(line) && !looksLikeBody) {
        start(cleanUsername(name), time);
        continue;
      }
      // Not a username — fall through and treat the line normally.
    }

    if (cozy) {
      start(cozy.username, cozy.timestamp);
    } else if (compact?.timeOnly) {
      pendingTime = compact.timestamp;
    } else if (compact) {
      start(compact.username, compact.timestamp, compact.inlineBody);
    } else if (current) {
      bodyLines.push(line);
    }
  }
  flush();

  return messages;
}

// ─── Coordinate attribution ──────────────────────────────────

/**
 * "@Name" up to where a coordinate starts, punctuation, another mention, or
 * end of line. Display names may contain spaces, so this is a heuristic — the
 * grounding UI lets the host correct it. An @ inside a word or path is no
 * mention (me@mail.com, maps/@48.85,2.29), and neither is @48.85, 2.29.
 */
const MENTION_REGEX = /(?<![\w/.])@(?!-?\d{1,3}[.,]\d)([^@\n]+?)(?=\s+[-+]?\d{1,3}[.,]\d|\s+[2-9CFGHJMPQRVWX]{8}\+|\s*[(@:;|]|\s*$)/g;

function extractMentions(line: string): string[] {
  const out: string[] = [];
  for (const match of withoutUrls(line).matchAll(MENTION_REGEX)) {
    const name = cleanUsername(match[1].trim().replace(/[,.:;]+$/, ''));
    if (name) out.push(name);
  }
  return out;
}

function coordKey(c: Coordinate): string {
  return `${c.lat.toFixed(6)},${c.lng.toFixed(6)}`;
}

/**
 * Turn a message body into attributed (player, coordinate) entries.
 * Walks line by line; a mention claims the first coordinate on its own line,
 * or — when its line has none — the first coordinate on the following line.
 */
export function extractEntries(author: string, body: string): SubmissionEntry[] {
  const lines = body.split('\n');
  const entries: SubmissionEntry[] = [];
  const seen = new Set<string>();
  /** Mention from the previous line still waiting for a coordinate. */
  let pendingMention: string | null = null;

  const push = (player: string, coord: Coordinate, sourceLine: string, viaMention: boolean) => {
    const key = `${player.toLowerCase()}|${coordKey(coord)}`;
    if (seen.has(key)) return;
    seen.add(key);
    // playerId is resolved to the registry at ingest (parsing is store-free).
    entries.push({ playerId: '', player, coord, sourceLine: sourceLine.trim(), viaMention });
  };

  for (const line of lines) {
    if (!line.trim()) continue;
    const coords = extractCoordinates(line);
    const mentions = extractMentions(line);

    let idx = 0;
    if (pendingMention && coords.length > 0 && mentions.length === 0) {
      push(pendingMention, coords[idx++], line, true);
      pendingMention = null;
    }
    for (const mention of mentions) {
      if (idx < coords.length) {
        push(mention, coords[idx++], line, true);
      } else {
        pendingMention = mention;
      }
    }
    for (; idx < coords.length; idx++) {
      push(author, coords[idx], line, false);
    }
  }

  return entries;
}

// ─── Fingerprints ────────────────────────────────────────────

function hashString(s: string): string {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}

/**
 * Stable content hash for a message — survives re-pasting the same thread so
 * review state can be re-applied. Image placeholder lines are stripped first
 * so a plain-text paste and a browser-HTML paste of the same message agree.
 */
export function messageFingerprint(username: string, body: string): string {
  const normalized = body
    .split('\n')
    .filter((line) => !isImageLine(line))
    .join('\n')
    .replace(/\s+/g, ' ')
    .trim();
  return hashString(`${username.toLowerCase()}|${normalized}`);
}

// ─── Entry point ─────────────────────────────────────────────

/**
 * Parse a pasted thread. Tries HTML first (real usernames + attachment URLs),
 * falls back to plain text. Returns one ParsedThreadMessage per Discord
 * message with all extracted coordinates attributed.
 */
export function parseThread(input: { text?: string; html?: string }, options: { parseHtml?: (html: string) => ThreadMessage[] } = {}): ParsedThreadMessage[] {
  let messages: ThreadMessage[] = [];
  if (input.html && options.parseHtml) {
    try {
      messages = options.parseHtml(input.html);
    } catch {
      messages = [];
    }
  }
  if (messages.length === 0 && input.text) {
    messages = parseThreadText(input.text);
  }

  return messages.map((message) => ({
    ...message,
    id: uid(),
    fingerprint: messageFingerprint(message.username, message.body),
    entries: extractEntries(message.username, message.body),
    excluded: false,
    reviewed: false,
  }));
}
