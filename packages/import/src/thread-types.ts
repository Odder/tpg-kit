import type { Coordinate } from '@tpg-kit/base';

/** A post's status on the bot, which owns it. */
export type BotStatus = 'incomplete' | 'seen' | 'verified' | 'rejected' | 'needs_edit' | 'ignored' | 'withdrawn';

/** What the bot says about a row that came from it. Replaced whole on every update. */
export interface BotRowInfo {
  status: BotStatus;
  /** Sent back with every decision, so nobody overwrites a change they haven't seen. */
  version: number;
  messageId?: string;
  reason?: string;
  /** By id only: a photo needs a login to fetch, so no link to one is ever stored. */
  photos: { id: string; state: string; isSpoiler?: true }[];
  /** What the bot's fingerprints found. Absent the first time a photo is seen. */
  history?: string;
  late?: true;
  forward?: true;
  flood?: true;
  /** They edited it after the round closed, and it's waiting for a decision on the bot. */
  heldEdit?: true;
}

// ========== Parsed submissions ==========

/** One Discord message as parsed from a pasted thread (text or HTML). */
export interface ThreadMessage {
  username: string;
  timestamp: string;
  /** Plain-text body of the message. */
  body: string;
  /** Real attachment URLs (only available from an HTML paste off Discord web). */
  imageUrls: string[];
  /** True when the body/text contains an attachment indicator ("Image" line). */
  hasImageIndicator: boolean;
}

/** A coordinate found in a message, attributed to a player. */
export interface SubmissionEntry {
  /**
   * Stable id of the player this coordinate belongs to (→ `HostPlayer.id`),
   * resolved at ingest from the observed `player` name. May point at a
   * provisional player minted for an unknown submitter.
   */
  playerId: string;
  /**
   * The observed display name this coordinate came in under (the author, or an
   * @mentioned partner) — what was actually pasted / handed over. Kept for
   * grounding and review; identity lives in `playerId`.
   */
  player: string;
  coord: Coordinate;
  /** The exact line of text the coordinate was parsed from — for grounding. */
  sourceLine: string;
  /** True when the coordinate was attributed via an @mention rather than the author. */
  viaMention: boolean;
  /** True when the host manually corrected or added this entry during review. */
  corrected?: boolean;
  /**
   * How confidently `playerId` was resolved from `player`. 'fuzzy' and 'none'
   * (a freshly-minted provisional player) are worth surfacing for a one-click
   * confirm; 'username'/'exact' are silent. Absent on manually-set entries.
   */
  match?: 'username' | 'exact' | 'fuzzy' | 'none';
  /**
   * The original submitted name, when this entry's player was auto-snapped to a
   * known player (homoglyphs, trailing emoji, slight misspelling). Lets the UI
   * show what happened and the host undo it.
   */
  autoMatchedFrom?: string;
  /**
   * Host ruling from Review: score this coordinate from somewhere other than
   * where it was submitted. Scoring only — `coord` stays the submission on
   * every map and export. See `ScoreAs`.
   */
  scoreAs?: ScoreAs;
  /** On a bot post: the entry this is, which is what ties a host's ruling to it. */
  botEntryId?: string;
  /** On a bot post: which entry to say when moving this one, counting from 1. */
  botEntryNumber?: number;
}

/**
 * Where a coordinate is SCORED from when that isn't where it was submitted —
 * a host ruling ("measure from the summit", "these two shot the same statue").
 * Everything scoring reads it (distance, place, points, dedupe picks, team
 * midpoints, the formula's lat/lng/land, cuts, 5Ks); nothing visual does.
 *
 * - 'spot': a location the host typed or picked on the map.
 * - 'link': "same as another submission" — scores wherever THAT entry scores,
 *   live (a later correction to it carries over), so the two tie. Addressed by
 *   the other message's fingerprint (stable across re-paste) + its entry index,
 *   within the same round's thread. A link that no longer resolves (message
 *   gone, edited on Discord, a loop) falls back to the submitted spot with a
 *   leaderboard warning.
 */
export type ScoreAs = { kind: 'spot'; coord: Coordinate; note?: string } | { kind: 'link'; fingerprint: string; entry: number; note?: string };

/** A message together with everything we extracted from it. */
export interface ParsedThreadMessage extends ThreadMessage {
  /** Stable id for UI selection/exclusion. */
  id: string;
  /**
   * Content hash (author + body) — stable across re-imports of the same
   * thread, so review state survives pasting the thread again.
   */
  fingerprint: string;
  entries: SubmissionEntry[];
  /** Host can exclude a message from scoring without deleting it. */
  excluded: boolean;
  /** Marked done in the review flow (persisted by fingerprint). */
  reviewed: boolean;
  /**
   * Where this row came from. Discord threads ('thread', the default) require an
   * image to count; structured spreadsheet/CSV rows ('csv') are trusted as-is —
   * the coordinate is the submission and there's no screenshot to verify. Posts
   * from the TPG bot ('bot') are too: it already decided if a photo was required.
   */
  source?: 'thread' | 'csv' | 'bot';
  /** On a post from the TPG bot: what the bot says about it. */
  bot?: BotRowInfo;
  /**
   * Hand-applied review bonuses, keyed by the formula's ReviewTerm id. A mark
   * control stores 1 (present = marked); an amount control stores the typed
   * value. Absent keys mean "not applied". Persisted with the review record so
   * re-pasting the thread keeps them.
   */
  bonuses?: Record<string, number>;
  /**
   * Hand-awarded in review ("this photo lives up to the criteria"): the
   * players credited on this submission can't be eliminated this round — a
   * gauntlet cut skips them and passes to the next-worst competitor. Round-
   * scoped by nature (messages belong to one round's thread) and travels in
   * the snapshot, so locked outcomes reproduce. Persisted with the review
   * record so re-pasting the thread keeps it.
   */
  immune?: boolean;
}
