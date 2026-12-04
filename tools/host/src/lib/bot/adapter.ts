/**
 * Turns the bot's submissions into the Host tool's rows, and works out the smallest
 * set of changes to bring a round up to date. Pure: the store applies the plan.
 *
 * Who owns what, per row:
 *  - The bot: what was posted, where, by whom, and its status.
 *  - The host: their rulings on it. Bonuses and immunity are on the row, which an
 *    update only touches where the bot owns the field. `scoreAs` is inside an entry,
 *    so it's carried across, tied to the bot's entry id, not to a position. A player
 *    editing their post makes new entries, so a ruling on the old one is dropped,
 *    and the plan says so: it no longer describes what's posted.
 *
 * A plan is empty when nothing changed, so an idle round writes nothing, and its
 * backup hash holds.
 */
import type { BotRowInfo, BotStatus, ParsedThreadMessage, SubmissionEntry } from '@tpg-kit/import';
import type { HostPlayer } from '@tpg-kit/scoring';
import { resolveDiscordPerson } from '@tpg-kit/scoring';
import type { BotPerson, BotSubmission } from '@tpg-kit/client';
import { BOT_DECISION } from '@tpg-kit/board';

// BOT_DECISION, with its doc comment, is @tpg-kit/board's (its bot-read.ts).
export { BOT_DECISION };

export const BOT_STATUS_WORDS: Record<BotStatus, string> = {
  seen: 'waiting',
  incomplete: 'incomplete',
  verified: 'verified',
  rejected: 'rejected',
  needs_edit: 'asked to edit',
  ignored: 'not a submission',
  withdrawn: 'deleted',
};

/** What the bot's fingerprints found. It only ever says what it found: the host weighs it. */
export const BOT_HISTORY_WORDS: Record<string, string> = {
  reviewed_before: 'Reviewed before',
  changed_since_review: 'Changed since review',
  used_before: 'Used before',
  looks_like: 'Looks like another photo',
  another_player: "Another player's photo",
};

export const personName = (person: BotPerson): string => person.nick ?? person.globalName ?? person.username;

export interface BotPlan {
  inserts: ParsedThreadMessage[];
  patches: { id: string; change: Partial<ParsedThreadMessage> }[];
  removes: { id: string; name: string }[];
  newPlayers: HostPlayer[];
  /** Players the registry already had, who now have a Discord id to go with them. */
  playerLinks: { id: string; discordUserId: string }[];
  /** Who edited a post a ruling was on, so that ruling has gone. */
  droppedRulings: string[];
  /** Rows that have just become verified, whose players may join the roster. */
  newlyVerified: ParsedThreadMessage[];
}

export interface PlanInput {
  current: readonly ParsedThreadMessage[];
  subs: readonly BotSubmission[];
  players: readonly HostPlayer[];
  /** A locked roster mints nobody: review flags the entry with no player. */
  allowCreate: boolean;
  /** For a coordinate that's only a name someone typed, with no Discord account behind it. */
  resolveName(name: string): { id: string; match: SubmissionEntry['match'] };
}

function rowInfo(sub: BotSubmission): BotRowInfo {
  return {
    status: sub.status,
    version: sub.version,
    ...(sub.messageId ? { messageId: sub.messageId } : {}),
    ...(sub.reason ? { reason: sub.reason } : {}),
    photos: sub.photos.map((photo) => ({ id: photo.id, state: photo.state, ...(photo.isSpoiler ? { isSpoiler: true as const } : {}) })),
    ...(sub.history !== 'first' ? { history: sub.history } : {}),
    ...(sub.timing === 'late' ? { late: true as const } : {}),
    ...(sub.isForward ? { forward: true as const } : {}),
    ...(sub.flood ? { flood: true as const } : {}),
    ...(sub.heldEdit ? { heldEdit: true as const } : {}),
  };
}

const changedKeys = ['username', 'timestamp', 'body', 'hasImageIndicator', 'entries', 'excluded', 'reviewed', 'bot'] as const;

export function planBotRound({ current, subs, players, allowCreate, resolveName }: PlanInput): BotPlan {
  const plan: BotPlan = { inserts: [], patches: [], removes: [], newPlayers: [], playerLinks: [], droppedRulings: [], newlyVerified: [] };
  const pool: HostPlayer[] = players.map((player) => ({ ...player }));
  const existingRows = new Map(current.filter((row) => row.source === 'bot').map((row) => [row.id, row]));

  const resolvePerson = (person: BotPerson): { id: string; match: SubmissionEntry['match'] } => {
    const name = personName(person);
    const found = resolveDiscordPerson({ discordUserId: person.discordUserId, username: person.username, displayName: name }, pool);
    if (found.id) {
      if (found.link) {
        plan.playerLinks.push({ id: found.id, discordUserId: person.discordUserId });
        const known = pool.find((player) => player.id === found.id);
        if (known) known.discordUserId = person.discordUserId;
      }
      return { id: found.id, match: found.match };
    }
    if (!allowCreate) return { id: '', match: 'none' };
    // Named after the bot's own id for them, so two tabs seeing the same newcomer make one
    // player. Never the Discord id: player ids end up in files that get passed around.
    const player: HostPlayer = { id: `p-b-${person.id}`, username: person.username, nickname: name, discordUserId: person.discordUserId };
    plan.newPlayers.push(player);
    pool.push(player);
    return { id: player.id, match: 'none' };
  };

  const entriesOf = (sub: BotSubmission, existing: ParsedThreadMessage | undefined): SubmissionEntry[] => {
    const previous = new Map((existing?.entries ?? []).filter((entry) => entry.botEntryId).map((entry) => [entry.botEntryId!, entry]));
    const entries: SubmissionEntry[] = [];
    sub.entries.forEach((entry, index) => {
      const { lat, lon, player } = entry.effective;
      if (lat === null || lon === null) return;
      const before = previous.get(entry.id);
      const person = player ?? (entry.observedName ? null : sub.author);
      const who = person ? resolvePerson(person) : resolveName(entry.observedName ?? '');
      // Once it's been said whether this player is new, it stays said. Otherwise the
      // next update finds them in the registry and the host never sees the question.
      const match = before && before.playerId === who.id ? before.match : who.match;
      entries.push({
        playerId: who.id,
        player: person ? personName(person) : (entry.observedName ?? ''),
        coord: { lat, lng: lon },
        sourceLine: entry.sourceLine ?? '',
        viaMention: entry.viaMention,
        ...(entry.corrected && entry.corrected.lat !== null ? { corrected: true } : {}),
        ...(match ? { match } : {}),
        botEntryId: entry.id,
        botEntryNumber: index + 1,
        ...(before?.scoreAs ? { scoreAs: before.scoreAs } : {}),
      });
    });
    return entries;
  };

  const seen = new Set<string>();
  for (const sub of subs) {
    if (sub.status === 'withdrawn') continue;
    seen.add(sub.id);
    const existing = existingRows.get(sub.id);
    const decision = BOT_DECISION[sub.status];
    const entries = entriesOf(sub, existing);
    const row: ParsedThreadMessage = {
      id: sub.id,
      fingerprint: `bot:${sub.messageId ?? sub.id}`,
      username: sub.author ? personName(sub.author) : (entries[0]?.player ?? 'Someone'),
      timestamp: sub.postedAt,
      body: sub.text ?? '',
      // A bot photo needs a login to fetch, so nothing that gets published or
      // saved may hold a link to one. Review fetches them by id from `bot.photos`.
      imageUrls: [],
      hasImageIndicator: sub.photos.length > 0,
      entries,
      excluded: decision.excluded,
      reviewed: decision.reviewed,
      source: 'bot',
      bot: rowInfo(sub),
    };

    if (!existing) {
      plan.inserts.push(row);
      if (row.reviewed && !row.excluded) plan.newlyVerified.push(row);
      continue;
    }
    const kept = new Set(entries.map((entry) => entry.botEntryId));
    if (existing.entries.some((entry) => entry.scoreAs && !kept.has(entry.botEntryId))) plan.droppedRulings.push(row.username);

    const change: Record<string, unknown> = {};
    for (const key of changedKeys) {
      if (JSON.stringify(existing[key]) !== JSON.stringify(row[key])) change[key] = row[key];
    }
    if (Object.keys(change).length === 0) continue;
    plan.patches.push({ id: row.id, change: change as Partial<ParsedThreadMessage> });
    if (row.reviewed && !row.excluded && !(existing.reviewed && !existing.excluded)) plan.newlyVerified.push(row);
  }

  // Deleted on Discord, erased, opted out, or moved to another round.
  for (const row of existingRows.values()) {
    if (!seen.has(row.id)) plan.removes.push({ id: row.id, name: row.username });
  }
  return plan;
}

export const planIsEmpty = (plan: BotPlan): boolean =>
  plan.inserts.length === 0 && plan.patches.length === 0 && plan.removes.length === 0 && plan.newPlayers.length === 0 && plan.playerLinks.length === 0;

export interface LockedDifferences {
  gone: number;
  changed: number;
  added: number;
}

/**
 * How a locked round's frozen rows differ from the bot today. Only what would change
 * a result counts: not a new version number, or a later post using the same photo.
 */
export function lockedDifferences(current: readonly ParsedThreadMessage[], subs: readonly BotSubmission[]): LockedDifferences {
  const live = new Map(subs.filter((sub) => sub.status !== 'withdrawn').map((sub) => [sub.id, sub]));
  const differences: LockedDifferences = { gone: 0, changed: 0, added: 0 };
  const rows = current.filter((row) => row.source === 'bot');
  for (const row of rows) {
    const sub = live.get(row.id);
    if (!sub) {
      differences.gone++;
      continue;
    }
    const places = (list: { lat: number | null; lon: number | null }[]) =>
      list
        .filter((at) => at.lat !== null && at.lon !== null)
        .map((at) => `${at.lat},${at.lon}`)
        .join(';');
    const frozen = row.entries.map((entry) => `${entry.coord.lat},${entry.coord.lng}`).join(';');
    if (row.bot?.status !== sub.status || frozen !== places(sub.entries.map((entry) => entry.effective))) differences.changed++;
  }
  const known = new Set(rows.map((row) => row.id));
  for (const id of live.keys()) if (!known.has(id)) differences.added++;
  return differences;
}
