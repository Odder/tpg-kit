// The cases for the two answers the Worker builds from R2 (D68): a season's tracker KML
// (seasons/get.ts) and the alias map (routes/aliases.ts). Their recording is
// test/__fixtures__/data-goldens.json, made on the synthetic season and map here; data.test.ts holds
// the Worker to those answers, its bucket holding the season and the map in D68's form. The private
// staging script's test (private/scripts/r2-data) holds its alias output to the same golden. Here,
// beside the Miniflare tests, because it reads the mock, whose DOM-typed client the Worker's own test
// program can't take.
//
// Synthetic throughout (D24): the mock's season, player-a style names, synthetic ids.

import { MOCK_EXPLORER_SEASON } from '@tpg-kit/client/mock';

/** The season's id. */
export const SEASON_ID = 'mystery-gauntlet-season-1';

/** The season's file as the bucket holds it: the mock's explorer season (SERVER-A's), as JSON. */
export const SEASON_JSON = JSON.stringify(MOCK_EXPLORER_SEASON);

/** A service key, under its secret's name. */
export const SERVICE_KEY = 'tpgsk_synthetic-key-for-the-season-kml-000000';
export const SERVICE_KEY_SECRET = 'SERVICE_KEY_SEASON_KML';
export async function serviceKeyHash(): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(SERVICE_KEY));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** One request to a handler: who asks, and for what. */
export interface DataCase {
  id: string;
  /** The season id the router hands the KML handler (none: the alias map). */
  season?: string;
  /** A bearer token, or the service key. */
  token?: string;
}

export const KML_CASES: DataCase[] = [
  { id: 'kml: a service key', season: SEASON_ID, token: SERVICE_KEY },
  { id: "kml: a member of the season's server", season: SEASON_ID, token: 'member-token' },
  { id: 'kml: a moderator', season: SEASON_ID, token: 'admin-token' },
  { id: 'kml: signed out', season: SEASON_ID },
  { id: 'kml: a member of another server', season: SEASON_ID, token: 'outsider-token' },
  { id: 'kml: a key it does not know', season: SEASON_ID, token: 'tpgsk_revoked-or-made-up' },
  { id: 'kml: a season it does not have', season: 'no-such-season', token: 'member-token' },
];

export const ALIAS_CASES: DataCase[] = [{ id: 'aliases: signed in', token: 'member-token' }, { id: 'aliases: signed out' }];

export const requestOf = (c: DataCase): Request =>
  new Request(
    `https://api.example.invalid${c.season ? `/seasons/${c.season}.kml` : '/aliases'}`,
    c.token ? { headers: { Authorization: `Bearer ${c.token}` } } : {},
  );

/** What a golden keeps of an answer: the status, every header, the body. */
export async function answerOf(res: Response): Promise<{ status: number; headers: [string, string][]; body: string }> {
  return { status: res.status, headers: [...res.headers].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)), body: await res.text() };
}

/**
 * The synthetic alias map in its id-keyed form (`{ players: { <Discord id>: { canonical_name, aliases,
 * … } } }`), with what the redaction
 * must handle: fields besides the two kept (an id among them), an entry with no name, one with
 * neither (dropped), aliases that aren't strings (dropped), and a key that's an array index, which
 * for-in visits first (so the order the map is served in isn't the file's).
 */
export const SYNTHETIC_ALIAS_MAP = {
  players: {
    '100000000000000003': { canonical_name: 'player-c', aliases: ['player-c-alt', 'pc'], discord_id: '100000000000000003', note: 'joined late' },
    '100000000000000001': { canonical_name: 'player-a', aliases: ['player-a-alt'] },
    '42': { canonical_name: 'player-d', aliases: [] },
    '100000000000000002': { aliases: ['player-b-alt'] },
    '100000000000000004': { canonical_name: '', aliases: [] },
    '100000000000000005': { canonical_name: 'player-e', aliases: ['player-e-alt', 7, null, 'pe'], display_name: 'Player E' },
  },
};

/** D68's form of a map: its entries in for-in order, each with its name and aliases only. */
export function d68Form(map: { players: Record<string, { canonical_name?: unknown; aliases?: unknown }> }): { players: unknown[] } {
  const players: unknown[] = [];
  for (const id in map.players) {
    const { canonical_name, aliases } = map.players[id];
    players.push({ canonical_name, aliases });
  }
  return { players };
}
