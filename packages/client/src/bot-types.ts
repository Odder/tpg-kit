/**
 * What the TPG bot's API answers with, as the Host tool uses it. The bot owns all
 * of this: captured submissions and their status. The Host tool owns scoring and
 * everything else, and never sends any of that back.
 */
import type { BotRoundTarget } from '@tpg-kit/board';
import type { BotStatus } from '@tpg-kit/import';

export interface BotPerson {
  id: string;
  discordUserId: string;
  username: string;
  globalName: string | null;
  nick: string | null;
}

export interface BotEntry {
  id: string;
  position: number;
  corrected: { lat: number | null; lon: number | null } | null;
  effective: { lat: number | null; lon: number | null; player: BotPerson | null };
  observedName: string | null;
  viaMention: boolean;
  sourceLine: string | null;
}

export interface BotPhoto {
  id: string;
  isSpoiler: boolean;
  state: string;
}

export interface BotSubmission {
  id: string;
  history: string;
  print: string;
  messageId: string | null;
  author: BotPerson | null;
  postedAt: string;
  timing: 'on_time' | 'late';
  isForward: boolean;
  status: BotStatus;
  reason: string | null;
  editedAfterReview: boolean;
  heldEdit: boolean;
  flood: boolean;
  version: number;
  text: string | null;
  entries: BotEntry[];
  photos: BotPhoto[];
}

export interface BotMe {
  userId: string;
  servers: { id: string; name: string | null; admin: boolean; canHost: boolean; games: { id: string; title: string }[] }[];
}

export interface BotGame {
  id: string;
  title: string;
  status: string;
  seasons: { id: string; number: number; title: string | null; status: string; thread_id: string; ended_at?: string | null }[];
}

export interface BotSeason {
  id: string;
  number: number;
  /** 'active' while it runs; 'ended' once it's over there, when `ended_at` says when. */
  status?: string;
  ended_at?: string | null;
  /** `closes_at`: when it closes by itself, if it does. */
  rounds: { id: string; ordinal: number; title: string; status: 'scheduled' | 'open' | 'closed'; closes_at?: string | null }[];
}

export interface BotRoundView {
  id: string;
  /** Its number in its season on the bot: "Round <ordinal>" is the title it gets when it's given none. */
  ordinal?: number;
  title: string;
  status: 'scheduled' | 'open' | 'closed';
  opens_at: string | null;
  closes_at: string | null;
  targets: BotRoundTarget[];
}

/** What the bot would say itself when a round opens and closes, and whether the game has it on. */
export interface BotRoundPosts {
  start: { on: boolean; text: string };
  end: { on: boolean; text: string };
}

/** A key just made for one game. The key itself exists only in this answer: it's handed on, never kept. */
export interface BotKeyCreated {
  id: string;
  key: string;
  prefix: string;
  scopes: string[];
  expiresAt: string;
}

/** A key in its game's list: the parts of it this tool reads. */
export interface BotKeyRow {
  id: string;
  expires_at: string;
  revoked_at: string | null;
}

export interface BotGameCreated {
  ok?: boolean;
  gameId: string;
  title: string;
  seasonId: string;
  seasonNumber: number;
  threadId: string;
}

/** What `round.open` answers. `posted` is 'ok' when a start post went in the thread, else why it didn't. */
export interface BotRoundOpened {
  roundId: string;
  title?: string;
  posted?: string;
}

export interface BotSeasonCreated {
  ok: boolean;
  seasonId: string;
  number: number;
  gameTitle: string;
}
