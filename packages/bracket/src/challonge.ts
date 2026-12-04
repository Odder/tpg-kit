// Reading a tournament off Challonge.
//
// Challonge has no public read API without a key, but the embed page at
// /:slug/module ships the whole bracket as JSON inside a <script> tag — the
// same payload its own React bracket renders from. It's public, unauthenticated
// and not bot-walled (the human-facing /:slug page is). So we fetch that page
// and lift the `TournamentStore` blob out of it.
//
// Cross-origin: challonge.com sends no CORS headers (nor a JSONP callback, nor
// a readable .json), so the browser can't read it directly and the fetch goes
// through a passthrough — the `/tpg-challonge` Vite proxy in dev, the
// same-origin `/challonge/:slug` Pages Function in production. Same shape
// either way, so there's exactly one parser. If neither is reachable, the
// caller falls back to a bundled snapshot.

import type { TMatch, TParticipant, TSide, TournamentData } from './types';
import { TOURNAMENTS } from './page-meta';

// The registry lives in page-meta.ts, which the link-preview Pages Function
// imports directly and so has to stay free of Vite-isms. Re-exported here
// because this is where the app has always reached for it.
export { TOURNAMENTS, DEFAULT_SLUG, tournamentBySlug, type TournamentRef } from './page-meta';

/** Public page for a tournament — where the bracket officially lives. */
export function challongeUrl(slug: string): string {
  return `https://challonge.com/${slug}`;
}

// ─────────────────────────────────────────────────────────────────────────
// Extraction
// ─────────────────────────────────────────────────────────────────────────

const STORE_KEY = "_initialStoreState['TournamentStore'] = ";

/**
 * Pull the first balanced `{…}` object starting at `from` out of a string.
 * The store is assigned inline in a script tag with more statements after it
 * on the same line, so we can't just slice to the newline — we have to match
 * braces, skipping anything inside string literals.
 */
function sliceJsonObject(text: string, from: number): string | null {
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = from; i < text.length; i++) {
    const c = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (c === '\\') escaped = true;
      else if (c === '"') inString = false;
      continue;
    }
    if (c === '"') inString = true;
    else if (c === '{') depth++;
    else if (c === '}') {
      depth--;
      if (depth === 0) return text.slice(from, i + 1);
    }
  }
  return null;
}

/** Raw shape of the bits of Challonge's store we actually read. */
interface RawPlayer {
  id: number;
  seed: number;
  display_name: string;
}
interface RawMatch {
  identifier: number;
  raw_identifier: string;
  round: number;
  state: string;
  player1: RawPlayer | null;
  player2: RawPlayer | null;
  player1_prereq_identifier: number | null;
  player2_prereq_identifier: number | null;
  scores: number[] | null;
  winner_id: number | null;
}
interface RawStore {
  tournament?: { state?: string; progress_meter?: number; tournament_type?: string };
  rounds?: { number: number; title: string }[];
  matches_by_round?: Record<string, RawMatch[]>;
}

/**
 * The prereq wins over the player. Once a tournament is running, Challonge
 * fills in *both* — the resolved player and the match they came from — and
 * reading the player first would flatten the whole bracket into 85 unconnected
 * matches. The player is only the truth for someone seeded straight in.
 */
function toSide(player: RawPlayer | null, prereq: number | null): TSide {
  if (prereq !== null && prereq !== undefined) return { kind: 'winner', matchId: prereq };
  if (player) return { kind: 'player', participantId: player.id };
  return { kind: 'empty' };
}

/**
 * Parse the module page's HTML into tournament data. Exported so the snapshot
 * script and the tests can run the exact same code path the app does.
 */
export function parseChallongeModule(html: string, slug: string, fetchedAt: number): TournamentData {
  const at = html.indexOf(STORE_KEY);
  if (at < 0) {
    throw new Error("Challonge's bracket data wasn't in the page — the embed format may have changed.");
  }
  const json = sliceJsonObject(html, at + STORE_KEY.length);
  if (!json) throw new Error("Challonge's bracket data was cut short.");

  let store: RawStore;
  try {
    store = JSON.parse(json) as RawStore;
  } catch {
    throw new Error("Challonge's bracket data didn't parse as JSON.");
  }

  const byRound = store.matches_by_round ?? {};
  const participants = new Map<number, TParticipant>();
  const matches: TMatch[] = [];

  for (const key of Object.keys(byRound).sort((a, b) => Number(a) - Number(b))) {
    for (const m of byRound[key]) {
      for (const p of [m.player1, m.player2]) {
        if (p && p.display_name && !participants.has(p.id)) {
          participants.set(p.id, { id: p.id, seed: p.seed, name: p.display_name });
        }
      }
      const scores = Array.isArray(m.scores) && m.scores.length >= 2 ? ([m.scores[0], m.scores[1]] as [number, number]) : null;
      matches.push({
        id: m.identifier,
        label: m.raw_identifier,
        round: m.round,
        sides: [toSide(m.player1, m.player1_prereq_identifier), toSide(m.player2, m.player2_prereq_identifier)],
        winnerId: m.winner_id ?? null,
        scores,
        state: m.state === 'complete' ? 'complete' : m.state === 'open' ? 'open' : 'pending',
      });
    }
  }

  if (matches.length === 0) {
    throw new Error('That Challonge bracket has no matches yet.');
  }

  const roundTitles = new Map<number, string>();
  for (const r of store.rounds ?? []) roundTitles.set(r.number, r.title);

  const ref = TOURNAMENTS.find((t) => t.slug === slug);
  return {
    slug,
    name: ref?.name ?? titleFromHtml(html) ?? slug,
    season: ref?.season ?? null,
    state: store.tournament?.state ?? 'unknown',
    progress: store.tournament?.progress_meter ?? 0,
    participants: [...participants.values()].sort((a, b) => a.seed - b.seed),
    matches,
    roundTitles,
    fetchedAt,
  };
}

/** Fallback display name, lifted from the page's og:title. */
function titleFromHtml(html: string): string | null {
  const m = html.match(/content='([^']*?)\s*-\s*Challonge'/) ?? html.match(/content="([^"]*?)\s*-\s*Challonge"/);
  return m ? m[1] : null;
}

// ─────────────────────────────────────────────────────────────────────────
// Snapshots
// ─────────────────────────────────────────────────────────────────────────

/** Wire format for a bundled snapshot — `roundTitles` can't survive JSON as a Map. */
export interface TournamentSnapshot extends Omit<TournamentData, 'roundTitles'> {
  roundTitles: Record<string, string>;
}

export function toSnapshot(data: TournamentData): TournamentSnapshot {
  return { ...data, roundTitles: Object.fromEntries(data.roundTitles) };
}

export function fromSnapshot(snap: TournamentSnapshot): TournamentData {
  return {
    ...snap,
    roundTitles: new Map(Object.entries(snap.roundTitles).map(([k, v]) => [Number(k), v])),
    fromSnapshot: true,
  };
}
