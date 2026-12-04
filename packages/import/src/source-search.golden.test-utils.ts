// The golden script for the dataset search (source-search.ts), and how it's pinned. The digests in
// source-search.test.ts are a recording: this same script run through three reference search
// blocks in a scratch harness: DataSourcePicker's sections memo for `picker`, DatasetsPlayers'
// searchGroups for `roster`, and TargetCard's rows memo (with its games on and no coordinates) for
// `games`. There, the components' sources were the script's lists, `allNamesFor` was the script's
// `communityNames`, and each row was run to see which item it loads. So a passing test says: the
// same query finds the same items, in the same order, in the same groups, in the same order of
// groups, under the same names.
//
// Each section prints what its caller kept. `picker`: the groups' order, and each hit with
// the name it shows (DataSourcePicker drops the groups' scores once they're sorted). `roster`:
// the groups' order and best score, and each hit (it shows players by their own name, and
// community CSVs and files by theirs). `games`: each game and its label.
//
// A section's golden is its line count and the SHA-256 of its text, written with the letters a-p
// for the hex digits 0-f. This file imports types only, so the harness can run it as it is. The
// names are made up.

import { createHash } from 'node:crypto';
import type { DatasetSourceGroup, RankedHit } from './source-search';
import type { User } from './user';

/** A community CSV as the components list it (the fields the search and the rows read). */
export interface Entry {
  discord_id: string;
  display_name: string;
  username: string;
  point_count: number;
}

/** A file on the CSV page. */
export interface File {
  id: string;
  name: string;
  pointCount: number;
}

/** A game as TargetCard's round source lists it. */
export interface Game {
  label: string;
  sub: string;
  ref: string;
}

/** What the script calls: source-search.ts, or a reference implementation in the same shape. */
export interface SourceSearchApi {
  searchDatasetSources(
    query: string,
    sources: { players: User[]; community: Entry[]; files: File[]; communityNames?: (e: Entry) => Iterable<string> },
  ): DatasetSourceGroup<Entry, File>[];
  rankByRelevance(query: string, items: readonly Game[], names: (g: Game) => Iterable<string>, limit: number): RankedHit<Game>[];
}

const letters = (hex: string) => hex.replace(/[0-9a-f]/g, (c) => 'abcdefghijklmnop'[Number.parseInt(c, 16)]);
const num = (n: number) => (Object.is(n, -0) ? '-0' : String(n));

/** mulberry32: a small seeded stream in [0, 1). */
function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Made-up names: some share words, prefixes or lengths so that scores tie, some differ in case
// only, some carry flair.
const WORDS = [
  'player-a',
  'player-b',
  'player-c',
  'player-ab',
  'rover',
  'rovers',
  'atlas',
  'atlases',
  'north star',
  'south star',
  'cellar door',
  'odd one',
  'oddly',
  'mapper',
  'mappers',
  'globe trotter',
  'pin drop',
  'host-one',
  'alpha',
  'alphabet',
  'alp',
  'zed',
  'q',
  'xy',
  'Lines',
  'Europe Lines',
  'River TPG',
  'Island TPG',
  'Desert Run',
  'abcdef',
  'abxyef',
  'abcxef',
  'tundra',
  'TUNDRA',
  'tundra 🌍',
  'tundra [MOD]',
  'café',
  'naïve',
  'ümlaut',
  'east-west',
  'east west',
  'eastwest',
  'k2',
  '1234',
  'A',
  'b',
];

const DATA_SEED = 44_001;

function lists() {
  const r = rng(DATA_SEED);
  const pick = <T>(xs: readonly T[]) => xs[Math.floor(r() * xs.length)];
  const id = (p: string, i: number) => `${p}${String(i).padStart(2, '0')}`;
  const players: User[] = Array.from({ length: 48 }, (_, i) => {
    const name = i % 7 === 3 ? '' : pick(WORDS);
    const user: User = { discord_id: id('u', i), name, username: pick(WORDS), pointCount: Math.floor(r() * 900) };
    if (i % 3 === 0) user.aliases = [pick(WORDS), pick(WORDS)];
    if (i % 11 === 5) user.aliases = [];
    return user;
  });
  const community: Entry[] = Array.from({ length: 30 }, (_, i) => ({
    discord_id: id('c', i),
    display_name: i % 5 === 0 ? players[i].name || players[i].username : pick(WORDS),
    username: i % 4 === 1 ? '' : pick(WORDS),
    point_count: Math.floor(r() * 900),
  }));
  const files: File[] = Array.from({ length: 20 }, (_, i) => ({
    id: id('f', i),
    name: i % 4 === 0 ? community[i].display_name : i % 4 === 1 ? `${pick(WORDS)}.csv` : pick(WORDS),
    pointCount: Math.floor(r() * 900),
  }));
  const games: Game[] = Array.from({ length: 36 }, (_, i) => ({
    label: i % 3 === 0 ? `${pick(WORDS)} TPG` : pick(WORDS),
    sub: `round ${i}`,
    ref: id('g', i),
  }));
  return { players, community, files, games };
}

/** The extra names a community CSV answers to in `picker`: some tie with its display name. */
export function communityNames(e: { display_name: string; username: string }): string[] {
  const names = [e.display_name, e.username];
  if (e.display_name.length % 3 === 0) names.push(e.display_name.toUpperCase());
  if (e.username.length % 4 === 1) names.push(`${e.username}!`, `${e.username}?`);
  return names;
}

/** The queries: every word, its prefixes, typos, case and flair changes, and random text. */
function queries(): string[] {
  const r = rng(DATA_SEED + 1);
  const out = new Set<string>();
  const alphabet = 'abcdefghijklmnopqrstuvwxyz -';
  const ch = () => alphabet[Math.floor(r() * alphabet.length)];
  for (const w of WORDS) {
    out.add(w);
    out.add(w.toUpperCase());
    for (let n = 1; n < w.length; n++) out.add(w.slice(0, n));
    for (let k = 0; k < 4; k++) {
      const i = Math.floor(r() * w.length);
      const edits = [
        w.slice(0, i) + w.slice(i + 1), // a missing character
        w.slice(0, i) + ch() + w.slice(i), // an extra one
        w.slice(0, i) + ch() + w.slice(i + 1), // a wrong one
        w.slice(0, i) + w.slice(i + 1, i + 2) + w.slice(i, i + 1) + w.slice(i + 2), // a swap
        `${w.slice(0, i)}${ch()}${ch()}${w.slice(i + 2)}`, // two wrong ones
      ];
      for (const e of edits) out.add(e);
    }
    out.add(`${w} 🌍`);
    out.add(`${w} [MOD]`);
    out.add(w.slice(1));
  }
  for (let k = 0; k < 120; k++) out.add(Array.from({ length: 1 + Math.floor(r() * 9) }, ch).join(''));
  return [...out].map((q) => q.trim()).filter((q, i, all) => q && all.indexOf(q) === i);
}

/** The script: every query through the three callers. One line per query and section. */
export function runSourceSearchScript(api: SourceSearchApi): Record<string, [number, string]> {
  const { players, community, files, games } = lists();
  const qs = queries();
  const sections = { picker: createHash('sha256'), roster: createHash('sha256'), games: createHash('sha256') };
  for (const q of qs) {
    const picker = api.searchDatasetSources(q, { players, community, files, communityNames });
    sections.picker.update(
      `${JSON.stringify(q)}: ${picker
        .map((g) => {
          if (g.kind === 'players') return `players [${g.hits.map((h) => `${h.player.discord_id}=${JSON.stringify(h.matchedName)}`)}]`;
          if (g.kind === 'community') return `community [${g.hits.map((h) => `${h.item.discord_id}=${JSON.stringify(h.matched)}`)}]`;
          return `files [${g.hits.map((h) => `${h.item.id}=${JSON.stringify(h.matched)}`)}]`;
        })
        .join(' ')}\n`,
    );

    const roster = api.searchDatasetSources(q, { players, community, files });
    sections.roster.update(
      `${JSON.stringify(q)}: ${roster
        .map((g) => {
          if (g.kind === 'players') return `players ${num(g.best)} [${g.hits.map((h) => h.player.discord_id)}]`;
          if (g.kind === 'community') return `community ${num(g.best)} [${g.hits.map((h) => `${h.item.discord_id}=${JSON.stringify(h.matched)}`)}]`;
          return `files ${num(g.best)} [${g.hits.map((h) => `${h.item.id}=${JSON.stringify(h.matched)}`)}]`;
        })
        .join(' ')}\n`,
    );

    const hits = api.rankByRelevance(q, games, (g) => [g.label], 5);
    sections.games.update(`${JSON.stringify(q)}: [${hits.map((h) => `${h.item.ref}=${JSON.stringify(h.matched)}`)}]\n`);
  }
  return Object.fromEntries(Object.entries(sections).map(([name, hash]) => [name, [qs.length, letters(hash.digest('hex'))] as [number, string]]));
}
