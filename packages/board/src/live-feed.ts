// The live round on a public board: what the Worker hands the board, and what
// the board was baked with so it can make sense of it.
//
// Two layers. A scored round is baked by the host and published when the round
// ends. The round in play is baked as its targets alone, and its posts are only
// a list: the Worker reads them from the TPG bot when someone is looking, keeps
// the few fields below and stores none of it, and the visitor's browser scores
// them with the host tool's own engine.
//
// Nothing here may carry a Discord id, a post's text or a photo.
// No app imports, so the Worker can bundle this without pulling in the app.

export interface LiveLatLon {
  lat: number;
  lon: number;
}

/** The game-state standard's target shapes, as the bot stores them. A circle is a point with an extra. */
export type LiveTarget = { type: 'point'; at: LiveLatLon; ext?: { shape: 'circle'; radiusKm: number } } | { type: 'line'; path: LiveLatLon[] };

/** One coordinate in the round in play. A post with several coordinates is several of these. */
export interface LivePost {
  /** The bot's id for this coordinate. Stable while the post lasts. */
  id: string;
  /**
   * Who it's for, as this board knows them: `p-h-` plus a keyed hash of their
   * Discord account, salted per board. Null when the bot only has a typed name.
   */
  player: string | null;
  /** The name the thread shows: server nickname, then global name, then username, or the typed name. */
  name: string;
  lat: number;
  lon: number;
  /** When it was posted (ISO 8601). Decides which post counts when a player has several. */
  at: string;
  /** False while it's waiting for a host's check. */
  verified: boolean;
  /** Posted after the round closed. */
  late: boolean;
}

export interface LiveRound {
  /** The bot's round id. A board with this id among its scored rounds has moved past it. */
  id: string;
  title: string;
  status: 'open' | 'closed';
  /** When the round closes (ISO 8601), if it has an end time. */
  closesAt: string | null;
  /** Public targets only. */
  targets: LiveTarget[];
  posts: LivePost[];
}

/** GET /leaderboards/:slug/live */
export interface LiveFeed {
  /** Epoch ms this was read from the bot. */
  asOf: number;
  /** The latest round that has started, or null when none has. */
  round: LiveRound | null;
  /** Set when the bot couldn't be read: the board keeps what it has and says updates are paused. */
  paused?: 'key' | 'bot';
}

/** PUT /leaderboards/:slug/live, owner only. The key is encrypted at rest and never read back. */
export interface LiveFeedSetup {
  guildId: string;
  gameId: string;
  seasonId: string;
  /** A bot key for this game with `read:submissions`. */
  key: string;
  /** The board's salt for `LivePost.player`, base64url. */
  salt: string;
}

/**
 * Baked into a snapshot when the host has the live round switched on. Its
 * presence is what tells the board to ask for a feed.
 */
export interface LiveBoardInfo {
  /** `p-h-…` id from a post → this board's player id, for anyone whose board id differs. */
  players: Record<string, string>;
  /**
   * The roster, for working out the field a gauntlet cut is measured against
   * and for team modes. Member ids are this board's (never a Discord id).
   */
  teams: { name?: string; memberIds: string[] }[];
  /**
   * The round in play, when it runs on the bot: its number and what the host has
   * given it by hand. Never a row or a coordinate, as the posts only ever come
   * through the feed. Absent when the host published with no such round.
   */
  handGiven?: LiveHandGiven;
}

/** Everything keyed by this board's competitor keys. */
export interface LiveHandGiven {
  /** The round this was published for. Any other round the feed brings gets none of it. */
  botRoundId: string;
  /** Its number: a season starting at 326 can't work that out from rounds it hasn't got yet. */
  index: number;
  /** Bonuses by competitor, then review term id (a ticked mark = 1, a typed amount = its value). */
  marks: Record<string, Record<string, number>>;
  /** Made immune from this round's gauntlet cut. */
  immune: string[];
  /** Knocked out by hand (a no-show, a rule breach) rather than by the cut. */
  manualEliminated: string[];
}

const fromBase64Url = (text: string): Uint8Array => {
  const binary = atob(text.replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
};

const toBase64Url = (bytes: Uint8Array): string =>
  btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');

/**
 * The id a Discord account goes by on one board: a keyed hash, so the same
 * person is the same id across publishes and live reads, and the Discord id
 * can't be recovered or checked by anyone without the board's salt. The host
 * tool and the Worker both call this, so the two always agree.
 */
export async function livePlayerId(discordUserId: string, salt: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', fromBase64Url(salt).buffer as ArrayBuffer, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(discordUserId));
  return `p-h-${toBase64Url(new Uint8Array(mac).slice(0, 16))}`;
}
