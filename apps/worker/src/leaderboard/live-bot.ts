// Reading the round in play from the TPG bot, and keeping only what the board
// is allowed to have.
//
// Everything the bot sends is read field by field into new objects, never
// spread: a field it adds tomorrow stops here. Nothing leaves that the contract
// (@tpg-kit/board's live-feed.ts) doesn't list, so no Discord ids, post text,
// photos, reasons or message ids. A status or field that isn't what's expected
// counts as absent, so anything odd means less data, not more.

import { livePlayerId, type LiveLatLon, type LivePost, type LiveRound, type LiveTarget } from '@tpg-kit/board/live-feed';

// The bot's address is BOT_API's alone: unset, the live round says paused (live-cache.ts, askBot).

/** 2000 submissions. Far more than a round gets, and it stays inside a free Worker's fetch budget. */
const MAX_SUBMISSION_PAGES = 20;
/** A long game's history takes a few reads to walk: this keeps any one read small, and the next carries on. */
const MAX_EVENT_PAGES = 10;
const EVENT_PAGE = 100;
const MAX_NAME_LENGTH = 100;
/** Who a post goes out as when all the bot has for them is a bare Discord id. */
const NO_NAME = 'A player';
/**
 * The bot writes the id of a `<@id>` mention it couldn't look up where the name
 * goes. That's no name, and beside its `p-h-` hash it would confirm the hash too.
 */
const BARE_DISCORD_ID = /^\d{15,}$/;
/** When a 429 doesn't say how long to wait. */
const DEFAULT_RETRY_MS = 60_000;

/** The bot couldn't be read, and how the board should describe that. Carries no text of the bot's. */
export class BotFailure extends Error {
  constructor(
    readonly paused: 'key' | 'bot',
    readonly status?: number,
    readonly retryAfterMs?: number,
  ) {
    super('The TPG bot could not be read');
    this.name = 'BotFailure';
  }
}

/** One GET under the guild, answered as parsed JSON or a BotFailure. */
export type BotRead = (path: string) => Promise<unknown>;

export function botReader(baseUrl: string, key: string, guildId: string, signal: AbortSignal): BotRead {
  return async (path) => {
    let res: Response;
    try {
      res = await fetch(`${baseUrl}/v1/guilds/${guildId}${path}`, {
        headers: { Authorization: `Bearer ${key}`, Accept: 'application/json' },
        // The bot doesn't redirect, and a bearer key shouldn't follow one if it ever did.
        redirect: 'manual',
        signal,
      });
    } catch {
      throw new BotFailure('bot');
    }
    if (res.ok) {
      try {
        return await res.json();
      } catch {
        throw new BotFailure('bot', res.status);
      }
    }
    // 401 is a key that's gone. 403 is one that can't do this (no read:submissions,
    // or its owner has stopped being a host). Either way the host has to fix the key.
    if (res.status === 401 || res.status === 403) throw new BotFailure('key', res.status);
    if (res.status === 429) throw new BotFailure('bot', res.status, retryAfterMs(res));
    throw new BotFailure('bot', res.status);
  };
}

function retryAfterMs(res: Response): number {
  const seconds = Number(res.headers.get('Retry-After'));
  return Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : DEFAULT_RETRY_MS;
}

type Json = Record<string, unknown>;

const isObject = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value);

const text = (value: unknown): string | null => (typeof value === 'string' && value ? value : null);

/** A name fit to show, so never a bare Discord id. */
function shownName(value: unknown): string | null {
  const name = text(value);
  return name && !BARE_DISCORD_ID.test(name.trim()) ? name : null;
}

const part = encodeURIComponent;

/**
 * Whether anything has happened in the game after `after`, and the cursor that
 * reaches the newest event. Those reads aren't logged on the bot. Any event
 * counts: an erasure from someone else's post shows up only as `player.*`.
 */
export async function changesSince(read: BotRead, gameId: string, after: string | null): Promise<{ cursor: string | null; changed: boolean }> {
  let cursor = after;
  let changed = false;
  for (let page = 0; page < MAX_EVENT_PAGES; page++) {
    const query = `?limit=${EVENT_PAGE}${cursor ? `&after=${part(cursor)}` : ''}`;
    const answer = await read(`/games/${part(gameId)}/events${query}`);
    if (!isObject(answer) || !Array.isArray(answer.events)) throw new BotFailure('bot');
    if (answer.events.length === 0) break;
    changed = true;
    const next = text(answer.cursor);
    if (!next) throw new BotFailure('bot');
    cursor = next;
    if (answer.events.length < EVENT_PAGE) break;
  }
  return { cursor, changed };
}

/** The round with the highest ordinal that has started, if any has. */
function latestStartedRoundId(season: unknown): string | null {
  if (!isObject(season) || !Array.isArray(season.rounds)) throw new BotFailure('bot');
  let best: { id: string; ordinal: number } | null = null;
  for (const round of season.rounds) {
    if (!isObject(round)) continue;
    const id = text(round.id);
    const status = text(round.status);
    const { ordinal } = round;
    if (!id || !status || status === 'scheduled' || typeof ordinal !== 'number') continue;
    if (!best || ordinal > best.ordinal) best = { id, ordinal };
  }
  return best?.id ?? null;
}

async function allSubmissions(read: BotRead, roundId: string): Promise<unknown[]> {
  const all: unknown[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < MAX_SUBMISSION_PAGES; page++) {
    const query: string = cursor ? `?cursor=${part(cursor)}` : '';
    const answer: unknown = await read(`/rounds/${part(roundId)}/submissions${query}`);
    if (!isObject(answer) || !Array.isArray(answer.submissions)) throw new BotFailure('bot');
    all.push(...answer.submissions);
    cursor = text(answer.nextCursor);
    if (!cursor) return all;
  }
  // Half a list would score as if it were the whole round, so say it couldn't be read.
  throw new BotFailure('bot');
}

/** The round in play, or null when the season hasn't started one. */
export async function readLiveRound(read: BotRead, seasonId: string, salt: string): Promise<LiveRound | null> {
  const roundId = latestStartedRoundId(await read(`/seasons/${part(seasonId)}`));
  if (!roundId) return null;

  const round = await read(`/rounds/${part(roundId)}`);
  if (!isObject(round)) throw new BotFailure('bot');
  const { status } = round;
  if (status !== 'open' && status !== 'closed') return null;

  return {
    id: roundId,
    title: text(round.title) ?? '',
    status,
    closesAt: text(round.closes_at),
    targets: toLiveTargets(round.targets),
    posts: await toLivePosts(await allSubmissions(read, roundId), salt),
  };
}

function latLon(value: unknown): LiveLatLon | null {
  if (!isObject(value)) return null;
  const { lat, lon } = value;
  if (typeof lat !== 'number' || typeof lon !== 'number') return null;
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
  return { lat, lon };
}

function circleOf(ext: unknown): { shape: 'circle'; radiusKm: number } | null {
  if (!isObject(ext) || ext.shape !== 'circle') return null;
  const { radiusKm } = ext;
  return typeof radiusKm === 'number' && Number.isFinite(radiusKm) && radiusKm > 0 ? { shape: 'circle', radiusKm } : null;
}

/** Public points (with a circle's radius, if it has one) and lines. A key with read:submissions also gets hidden targets. */
export function toLiveTargets(targets: unknown): LiveTarget[] {
  if (!Array.isArray(targets)) return [];
  const out: LiveTarget[] = [];
  for (const target of targets) {
    if (!isObject(target) || target.visibility !== 'public' || !isObject(target.geometry)) continue;
    const { geometry } = target;
    if (geometry.type === 'point') {
      const at = latLon(geometry.at);
      if (!at) continue;
      const ext = circleOf(target.ext);
      out.push(ext ? { type: 'point', at, ext } : { type: 'point', at });
    } else if (geometry.type === 'line' && Array.isArray(geometry.path)) {
      const path = geometry.path.map(latLon);
      if (path.length >= 2 && path.every((point): point is LiveLatLon => point !== null)) {
        out.push({ type: 'line', path });
      }
    }
  }
  return out;
}

interface Person {
  discordUserId: string;
  /** Null when all the bot has for them is an id. */
  name: string | null;
}

function personOf(value: unknown): Person | null {
  if (!isObject(value)) return null;
  const discordUserId = text(value.discordUserId);
  if (!discordUserId) return null;
  return { discordUserId, name: shownName(value.nick) ?? shownName(value.globalName) ?? shownName(value.username) };
}

const shortName = (name: string) => name.slice(0, MAX_NAME_LENGTH);

/**
 * One LivePost per coordinate, from the submissions the Host tool counts:
 * waiting for a check (`seen`) or checked (`verified`). See BOT_DECISION in
 * @tpg-kit/board's bot-read.ts, which this follows.
 */
export async function toLivePosts(submissions: readonly unknown[], salt: string): Promise<LivePost[]> {
  const ids = new Map<string, Promise<string>>();
  const playerId = (discordUserId: string): Promise<string> => {
    let id = ids.get(discordUserId);
    if (!id) {
      id = livePlayerId(discordUserId, salt);
      ids.set(discordUserId, id);
    }
    return id;
  };

  const posts: LivePost[] = [];
  for (const submission of submissions) {
    if (!isObject(submission) || (submission.status !== 'seen' && submission.status !== 'verified')) continue;
    const at = text(submission.postedAt);
    if (!at || Number.isNaN(Date.parse(at)) || !Array.isArray(submission.entries)) continue;

    for (const entry of submission.entries) {
      if (!isObject(entry) || !isObject(entry.effective)) continue;
      const id = text(entry.id);
      const place = latLon({ lat: entry.effective.lat, lon: entry.effective.lon });
      if (!id || !place) continue;

      // Having one decides who it's for, even when it's only an id: a mention claims the
      // coordinate for someone else, so that never falls back to the post's author.
      const observed = text(entry.observedName);
      const assigned = entry.effective.player;
      const person = assigned !== null && assigned !== undefined ? personOf(assigned) : observed ? null : personOf(submission.author);
      if (!person && !observed) continue;

      posts.push({
        id,
        player: person ? await playerId(person.discordUserId) : null,
        name: shortName(person?.name ?? shownName(observed) ?? NO_NAME),
        lat: place.lat,
        lon: place.lon,
        at,
        verified: submission.status === 'verified',
        late: submission.timing === 'late',
      });
    }
  }
  return posts;
}
