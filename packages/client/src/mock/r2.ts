// The mock's world as the Worker keeps it in R2: every object the Worker's handlers read or write,
// at its key, with the content type the Worker writes it with, so a real Worker can be run on the
// mock's world (the contract subject seeds a Miniflare bucket with it). The key layout is the
// Worker's (apps/worker/src, by the files that read and write each key), with its data/ prefix (D68):
//
//   csvs/<id>.csv, csvs/<id>.meta.json                        routes/upload.ts
//   leaderboards/<slug>.json, .meta.json, .kml                leaderboard/types.ts, publish.ts
//   leaderboards/<slug>.live.json (sealed)                    leaderboard/types.ts, live-config.ts
//   games-directory/moderation.json                           leaderboard/listing.ts
//   backups/<id>/contexts/<ctx>/latest.json and v/<at>.json   backup/limits.ts, put-manifest.ts
//   backups/<id>/blobs/<sha256>                               backup/limits.ts, blob.ts
//   short/<code>.json                                         short/types.ts, create.ts
//   fairdraw/<code>.json                                      fairdraw/types.ts, create.ts
//   data/aliases.json                                         the alias map without its ids, in order (D68)
//   data/tournaments/<slug>.json                              a tournament's snapshot
//   data/worldcup/config.json                                 the World Cup's config
//   data/seasons/<id>.json, <id>/files.json, <id>/files/<n>   a season, its downloads' list, each file
//
// Two things R2 can't take from the mock: when an object was written (R2 stamps `uploaded` itself,
// which the backups' rate limit reads: put-manifest.ts), and the live round's key and salt in the
// clear (the Worker seals them under LIVE_KEY_SECRET, so the seal here needs that secret: without
// it no .live.json is written, as on a Worker that can't keep a bot key).
//
// The moderation file is always written, empty or not: without it the Worker falls back to its own
// seed list of approved boards (listing.ts), which isn't the mock's world.

import type { MockState, StoredBoard } from './state';

/** One object in the bucket: its key, its body and the content type the Worker gives it. */
export interface MockR2Object {
  key: string;
  body: string;
  contentType?: string;
}

export interface MockR2Options {
  /** The Worker's LIVE_KEY_SECRET: each board's live round is sealed with it. Without it, none is written. */
  liveKeySecret?: string;
}

const JSON_TYPE = 'application/json';

/** Every object of the world, in key order. */
export async function mockR2Objects(state: MockState, options: MockR2Options = {}): Promise<MockR2Object[]> {
  const out: MockR2Object[] = [];
  const put = (key: string, body: string, contentType?: string) => out.push(contentType ? { key, body, contentType } : { key, body });

  for (const [id, { meta, csv }] of state.csvs) {
    put(`csvs/${id}.csv`, csv, 'text/csv; charset=utf-8');
    put(`csvs/${id}.meta.json`, JSON.stringify(meta), JSON_TYPE);
  }

  for (const [slug, board] of state.boards) {
    put(`leaderboards/${slug}.json`, board.snapshot, JSON_TYPE);
    put(`leaderboards/${slug}.meta.json`, JSON.stringify(board.meta), JSON_TYPE);
    if (board.kml !== null) put(`leaderboards/${slug}.kml`, board.kml, 'application/vnd.google-earth.kml+xml');
    if (board.live && options.liveKeySecret) {
      put(`leaderboards/${slug}.live.json`, JSON.stringify(await sealLive(slug, board.live, options.liveKeySecret)), JSON_TYPE);
    }
  }

  put('games-directory/moderation.json', JSON.stringify(Object.fromEntries(state.moderation)), JSON_TYPE);

  for (const [id, mine] of state.backups) {
    for (const [ctx, context] of mine.contexts) {
      put(`backups/${id}/contexts/${ctx}/latest.json`, context.latest, JSON_TYPE);
      for (const [at, version] of context.versions) put(`backups/${id}/contexts/${ctx}/v/${at}.json`, version, JSON_TYPE);
    }
    for (const [hash, blob] of mine.blobs) put(`backups/${id}/blobs/${hash}`, blob, 'text/plain; charset=utf-8');
  }

  for (const [code, record] of state.shortLinks) put(`short/${code}.json`, JSON.stringify(record), JSON_TYPE);
  for (const [code, contract] of state.contracts) put(`fairdraw/${code}.json`, contract, JSON_TYPE);

  put('data/aliases.json', JSON.stringify({ players: state.aliases }), JSON_TYPE);
  for (const [slug, snapshot] of state.tournaments) put(`data/tournaments/${slug}.json`, JSON.stringify(snapshot), JSON_TYPE);
  if (state.worldcup) put('data/worldcup/config.json', JSON.stringify(state.worldcup), JSON_TYPE);
  for (const [id, season] of state.seasons) put(`data/seasons/${id}.json`, JSON.stringify(season), JSON_TYPE);
  for (const [id, files] of state.seasonFiles) {
    put(`data/seasons/${id}/files.json`, JSON.stringify({ files: files.files }), JSON_TYPE);
    for (const [name, file] of files.bodies) put(`data/seasons/${id}/files/${name}`, file.body, file.type);
  }

  return out.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
}

// ─── The live round's seal (leaderboard/live-config.ts) ───

const encode = (text: string) => new TextEncoder().encode(text);

const toBase64Url = (bytes: Uint8Array): string =>
  btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');

async function aesKey(secret: string): Promise<CryptoKey> {
  const material = await crypto.subtle.importKey('raw', encode(secret), 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(0), info: encode('tpg-csv live key v1') },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

/**
 * The stored live setup, as sealLiveConfig writes it: the ids in the clear, the key and salt sealed
 * together. The Worker draws a fresh IV on every save; here it comes from the slug, so a world seeds
 * the same bytes every time.
 */
async function sealLive(slug: string, live: NonNullable<StoredBoard['live']>, secret: string) {
  const iv = new Uint8Array(await crypto.subtle.digest('SHA-256', encode(`live iv ${slug}`))).slice(0, 12);
  const sealed = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await aesKey(secret), encode(JSON.stringify({ key: live.key, salt: live.salt })));
  return { guildId: live.guildId, gameId: live.gameId, seasonId: live.seasonId, iv: toBase64Url(iv), sealed: toBase64Url(new Uint8Array(sealed)) };
}
