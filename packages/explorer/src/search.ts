// Typing into the Games line: "gauntlet 3 7" finds TPG Gauntlet › Season 3 ›
// Round 7. Words match game names (every word somewhere in the name); numbers
// at the end, or "s3" / "season 3" / "r7" / "round 7", pick the season and
// round. A server's name ("US") narrows to that server.

import { compareLabel, roundLabel, seasonLabel, shortRound, shortSeason, type Table } from './table';
import type { GameRef } from './query';

export interface GameSuggestion {
  ref: GameRef;
  label: string;
  /** Rounds it covers. */
  rounds: number;
}

interface GameEntry {
  name: string;
  norm: string;
  server: string;
  rounds: number;
  seasons: Map<string, string[]>;
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '');

const trees = new WeakMap<Table, GameEntry[]>();
function gameTree(t: Table): GameEntry[] {
  let tree = trees.get(t);
  if (tree) return tree;
  const byGame = new Map<number, GameEntry & { votes: Map<number, number> }>();
  for (const R of t.rounds) {
    let g = byGame.get(R.game);
    if (!g) {
      g = { name: t.games[R.game], norm: norm(t.games[R.game]), server: '', rounds: 0, seasons: new Map(), votes: new Map() };
      byGame.set(R.game, g);
    }
    g.rounds++;
    g.votes.set(R.server, (g.votes.get(R.server) ?? 0) + 1);
    const list = g.seasons.get(R.season);
    if (list) list.push(R.round);
    else g.seasons.set(R.season, [R.round]);
  }
  tree = [...byGame.values()].map((g) => {
    let top = 0,
      server = -1;
    for (const [s, v] of g.votes)
      if (v > top) {
        top = v;
        server = s;
      }
    for (const list of g.seasons.values()) list.sort(compareLabel);
    return { name: g.name, norm: g.norm, server: t.servers[server] ?? '', rounds: g.rounds, seasons: g.seasons };
  });
  trees.set(t, tree);
  return tree;
}

interface Parsed {
  words: string[];
  season?: string;
  round?: string;
  server?: string;
}

export function parseGameQuery(text: string, servers: string[]): Parsed {
  const tokens = text.trim().split(/\s+/).filter(Boolean);
  const out: Parsed = { words: [] };
  const numbers: string[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    const low = tok.toLowerCase();
    const next = tokens[i + 1];
    if ((low === 'season' || low === 's') && next && /^\d+(\.\d+)?$/.test(next)) {
      out.season = next;
      i++;
      continue;
    }
    if ((low === 'round' || low === 'r') && next && /^\d+$/.test(next)) {
      out.round = next;
      i++;
      continue;
    }
    let m = low.match(/^s(\d+(?:\.\d+)?)$/);
    if (m) {
      out.season = m[1];
      continue;
    }
    m = low.match(/^r(\d+)$/);
    if (m) {
      out.round = m[1];
      continue;
    }
    if (/^\d+(\.\d+)?$/.test(tok)) {
      numbers.push(tok);
      continue;
    }
    const server = servers.find((s) => s && s.toLowerCase() === low);
    if (server) {
      out.server = server;
      continue;
    }
    out.words.push(norm(tok));
  }
  // Bare numbers: season first, then round.
  if (numbers.length && out.season === undefined) out.season = numbers.shift();
  if (numbers.length && out.round === undefined) out.round = numbers.shift();
  out.words = out.words.filter(Boolean);
  return out;
}

export function searchGames(t: Table, text: string, limit = 8): GameSuggestion[] {
  const q = parseGameQuery(text, t.servers);
  if (!q.words.length && !q.server) return [];
  const tree = gameTree(t);
  const first = q.words[0] ?? '';
  const hits = tree
    .filter((g) => (!q.server || g.server === q.server) && q.words.every((w) => g.norm.includes(w)))
    .sort((a, b) => Number(b.norm.startsWith(first)) - Number(a.norm.startsWith(first)) || b.rounds - a.rounds || compareLabel(a.name, b.name));

  const out: GameSuggestion[] = [];
  if (!q.words.length && q.server) {
    out.push({ ref: { server: q.server }, label: `Every ${q.server} game`, rounds: hits.reduce((s, g) => s + g.rounds, 0) });
  }
  for (const g of hits) {
    if (out.length >= limit) break;
    const rounds = q.season !== undefined ? g.seasons.get(q.season) : undefined;
    if (rounds && q.round !== undefined && rounds.includes(q.round)) {
      out.push({
        ref: { game: g.name, season: q.season, round: q.round },
        label: `${g.name} › ${seasonLabel(q.season!)} › ${roundLabel(q.round!)}`,
        rounds: 1,
      });
    }
    if (rounds && out.length < limit) {
      out.push({ ref: { game: g.name, season: q.season }, label: `${g.name} › ${seasonLabel(q.season!)}`, rounds: rounds.length });
    }
    if (out.length < limit) out.push({ ref: { game: g.name }, label: g.name, rounds: g.rounds });
  }
  return out.slice(0, limit);
}

/** The games with the most rounds — what to offer before anything's typed. */
export function topGames(t: Table, limit = 6): GameSuggestion[] {
  return [...gameTree(t)]
    .sort((a, b) => b.rounds - a.rounds || compareLabel(a.name, b.name))
    .slice(0, limit)
    .map((g) => ({ ref: { game: g.name }, label: g.name, rounds: g.rounds }));
}

/** Does `a` cover everything `b` does? ({game} covers {game, season}.) */
export function refCovers(a: GameRef, b: GameRef): boolean {
  return (['server', 'game', 'season', 'round'] as const).every((f) => a[f] === undefined || a[f] === b[f]);
}

/** The seasons of a game, newest first, with their rounds in order. */
export function seasonsOf(t: Table, game: string): { season: string; rounds: string[] }[] {
  const g = gameTree(t).find((x) => x.name === game);
  if (!g) return [];
  return [...g.seasons.entries()].map(([season, rounds]) => ({ season, rounds })).sort((a, b) => compareLabel(b.season, a.season));
}

/** A ref as words: "US › TPG Gauntlet › Season 3" (short: "TPG Gauntlet › S3 › R7"). */
export function refLabel(ref: GameRef, short = false): string {
  const parts: string[] = [];
  if (ref.server !== undefined && ref.game === undefined) parts.push(ref.server ? `${ref.server} games` : 'No server');
  if (ref.game !== undefined) parts.push(ref.game);
  if (ref.season !== undefined) parts.push(short ? shortSeason(ref.season) : seasonLabel(ref.season));
  if (ref.round !== undefined) parts.push(short ? shortRound(ref.round) : roundLabel(ref.round));
  return parts.join(' › ') || 'Any game';
}
