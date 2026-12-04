// The one thing the live round keeps at rest: which bot game a board reads, plus
// a bot key for that game and the board's salt, sealed with AES-GCM under
// LIVE_KEY_SECRET. It lives at LIVE_KEY(slug), next to the board and never in
// its meta. No route reads this object back.
//
// The ids stay in the clear so the access check can run without decrypting
// anything. The key and salt are sealed together, once, so the two can't be
// swapped or read apart, and a fresh IV per save doubles as the version the
// feed's cache is filed under: a new setup never reads an old setup's cache.

import { serverById } from '../lib/servers';
import type { LiveFeedSetup } from '@tpg-kit/board/live-feed';
import type { Env } from '../types';
import { LIVE_KEY } from './types';

/** What's stored at LIVE_KEY(slug). */
export interface LiveConfig {
  guildId: string;
  gameId: string;
  seasonId: string;
  /** AES-GCM nonce, base64url. New on every save. */
  iv: string;
  /** The sealed `{ key, salt }`, base64url. */
  sealed: string;
}

export interface LiveSecrets {
  key: string;
  salt: string;
}

/** Bot ids are ULIDs. Tighter than that wouldn't buy anything; looser would let a path through. */
const BOT_ID_RE = /^[0-9A-Za-z_-]{1,64}$/;
/** The bot refuses anything longer than 100 characters as a key. */
const BOT_KEY_RE = /^tpgb_[0-9A-Za-z_-]{1,95}$/;
const SALT_RE = /^[0-9A-Za-z_-]+$/;
const MIN_SALT_BYTES = 16;
const MAX_SALT_BYTES = 64;

function isSalt(value: unknown): value is string {
  if (typeof value !== 'string' || !SALT_RE.test(value) || value.length % 4 === 1) return false;
  const bytes = Math.floor((value.length * 3) / 4);
  return bytes >= MIN_SALT_BYTES && bytes <= MAX_SALT_BYTES;
}

/** A setup with exactly the fields it should have, or what's wrong with it, said plainly. */
export function parseLiveSetup(body: unknown): { ok: true; setup: LiveFeedSetup } | { ok: false; error: string } {
  const raw = (typeof body === 'object' && body !== null ? body : {}) as Record<string, unknown>;
  const { guildId, gameId, seasonId, key, salt } = raw;
  if (typeof guildId !== 'string' || !serverById(guildId)) {
    return { ok: false, error: "I don't know that Discord server." };
  }
  if (typeof gameId !== 'string' || !BOT_ID_RE.test(gameId)) {
    return { ok: false, error: "That doesn't look like a game id from the TPG bot." };
  }
  if (typeof seasonId !== 'string' || !BOT_ID_RE.test(seasonId)) {
    return { ok: false, error: "That doesn't look like a season id from the TPG bot." };
  }
  if (typeof key !== 'string' || !BOT_KEY_RE.test(key)) {
    return { ok: false, error: "That doesn't look like a TPG bot key. They start with tpgb_." };
  }
  if (!isSalt(salt)) {
    return { ok: false, error: `The board's salt has to be base64url, ${MIN_SALT_BYTES} to ${MAX_SALT_BYTES} bytes.` };
  }
  return { ok: true, setup: { guildId, gameId, seasonId, key, salt } };
}

const encode = (text: string) => new TextEncoder().encode(text);

const toBase64Url = (bytes: Uint8Array): string =>
  btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');

const fromBase64Url = (text: string): Uint8Array => Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/')), (char) => char.charCodeAt(0));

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

export async function sealLiveConfig(setup: LiveFeedSetup, secret: string): Promise<LiveConfig> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const plain = encode(JSON.stringify({ key: setup.key, salt: setup.salt }));
  const sealed = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await aesKey(secret), plain);
  return {
    guildId: setup.guildId,
    gameId: setup.gameId,
    seasonId: setup.seasonId,
    iv: toBase64Url(iv),
    sealed: toBase64Url(new Uint8Array(sealed)),
  };
}

/** The key and salt, or null when they can't be opened (the secret changed, say). */
export async function openLiveConfig(config: LiveConfig, secret: string): Promise<LiveSecrets | null> {
  try {
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromBase64Url(config.iv) }, await aesKey(secret), fromBase64Url(config.sealed));
    const { key, salt } = JSON.parse(new TextDecoder().decode(plain)) as Partial<LiveSecrets>;
    return typeof key === 'string' && typeof salt === 'string' ? { key, salt } : null;
  } catch {
    return null;
  }
}

/** The board's live setup. One that's missing or unreadable counts as none. */
export async function readLiveConfig(env: Env, slug: string): Promise<LiveConfig | null> {
  const obj = await env.CSV_BUCKET.get(LIVE_KEY(slug));
  if (!obj) return null;
  try {
    const config = (await obj.json()) as Partial<LiveConfig>;
    const { guildId, gameId, seasonId, iv, sealed } = config;
    if ([guildId, gameId, seasonId, iv, sealed].some((field) => typeof field !== 'string')) return null;
    return config as LiveConfig;
  } catch {
    return null;
  }
}
