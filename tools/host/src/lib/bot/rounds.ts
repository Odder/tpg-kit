/** What the Host tool sends the bot about a round. Pure, so the rules can be tested without a browser. */
import { missingListedBy, type MissingPlayer } from '@tpg-kit/format';
import type { AnnouncementTemplate, HostPlayer } from '@tpg-kit/scoring';
import type { GeneratedTarget } from '@tpg-kit/targets';

/** The game-state standard's shapes, which the bot stores as they are. A circle is a point with an extra. */
export type BotTarget =
  | { type: 'point'; at: { lat: number; lon: number }; ext?: { shape: 'circle'; radiusKm: number } }
  | { type: 'line'; path: { lat: number; lon: number }[] };

export function botTargets(targets: readonly GeneratedTarget[]): BotTarget[] {
  return targets.map((target) => {
    const at = { lat: target.coord.lat, lon: target.coord.lng };
    if (target.lineEnd) return { type: 'line', path: [at, { lat: target.lineEnd.lat, lon: target.lineEnd.lng }] };
    return target.radius ? { type: 'point', at, ext: { shape: 'circle', radiusKm: target.radius } } : { type: 'point', at };
  });
}

/** The longest a round can run on the bot: it refuses anything over a year. */
export const BOT_MAX_LASTS_MS = 365 * 86_400_000;

/**
 * How long a round has left, from its end time. Nothing, if that's unset, unreadable or past, or
 * more than the bot will take (a year): it never gets a length it would refuse.
 */
export function lastsMsUntil(endTime: string | undefined, now: number): number | undefined {
  if (!endTime) return undefined;
  const end = new Date(endTime).getTime();
  return Number.isFinite(end) && end > now && end - now <= BOT_MAX_LASTS_MS ? end - now : undefined;
}

/**
 * Who a results post mentions by Discord id, which are the only pings it can make. A
 * plain @handle stays inert: the bot never pings anyone it wasn't told to.
 */
export function mentionedUserIds(text: string): string[] {
  return [...new Set([...text.matchAll(/<@!?(\d{15,})>/g)].map((match) => match[1]))];
}

/** A template that's about the round's results, so it can go up as the results post. */
export const isResultsTemplate = (template: string | undefined): boolean => !!template && /\{(results|podium|winner|resultCount)\b/.test(template);

/** A template that chases people who haven't posted, so it can go as a reminder. */
export const isReminderTemplate = (template: string | undefined): boolean => !!template && /\{missing[:}]/.test(template);

/** 'edit' fixes the bot's post of the message's kind (start, end or results) with this message's words. */
export type BotOffer = 'post' | 'remind' | 'edit';

/**
 * What a message on Communications can do through the bot, which follows the state of the round
 * it's linked to there and what the message is. Starting, ending and posting results happen from
 * the round bar, with the host's message for each. Here, a message of one of those kinds can fix
 * the post that went out, a reminder pings who's missing, and anything else goes as a post of its own.
 */
export function botOffers(
  roundStatus: string | undefined,
  announcement: Pick<AnnouncementTemplate, 'name' | 'template'> | undefined,
  resultsPosted: boolean,
): BotOffer[] {
  if (!announcement || (roundStatus !== 'open' && roundStatus !== 'closed')) return [];
  switch (announcementRole(announcement)) {
    case 'reminder':
      return roundStatus === 'open' ? ['remind'] : [];
    case 'start':
      return ['edit'];
    case 'end':
      return roundStatus === 'closed' ? ['edit'] : [];
    case 'results':
      return resultsPosted ? ['edit'] : [];
    default:
      return ['post'];
  }
}

export interface ReminderPeople {
  userIds: string[];
  /** Who the template would list, but who the bot can't ping: it hasn't seen them yet. */
  unreachable: string[];
}

/** A handle that's really a Discord id. Some hosts keep those in the username field. */
const numericId = (value: string | undefined) => (value && /^\d{15,}$/.test(value) ? value : undefined);

/**
 * Who a reminder should ping: exactly who the template's \`{missing}\` would list, so a
 * \`played:N\` or a player who opted out here means the same as it does when copied.
 */
export function reminderPeople(template: string, missing: readonly MissingPlayer[], players: readonly HostPlayer[]): ReminderPeople {
  const byId = new Map(players.map((player) => [player.id, player]));
  const people: ReminderPeople = { userIds: [], unreachable: [] };
  for (const listed of missingListedBy(template, [...missing])) {
    const known = listed.id ? byId.get(listed.id) : undefined;
    const userId = known?.discordUserId ?? numericId(known?.username);
    if (userId) people.userIds.push(userId);
    else people.unreachable.push(listed.name);
  }
  return people;
}

/** What a round is called on the bot: its name here, else its number. */
export const botRoundTitle = (round: { name?: string; index: number }): string => round.name?.trim() || `Round ${round.index}`;

/**
 * A bot round's title as a name for the round here, when it was opened on Discord first: its own
 * name ("Bonus round"), never a plain "Round N". That's the bot's default, and its numbers needn't
 * be this competition's.
 */
export function nameFromBot(title: string | undefined): string | undefined {
  const name = title?.trim();
  return name && !/^round\s*#?\d+$/i.test(name) ? name : undefined;
}

/**
 * Mentions as Discord shows them, for a preview: `<@id>` becomes @their name when it's known,
 * else @someone. Nothing else changes.
 */
export function mentionsInWords(text: string, nameOf: (userId: string) => string | undefined): string {
  return text.replace(/<@!?(\d{15,})>/g, (_, id: string) => `@${nameOf(id)?.trim() || 'someone'}`);
}

// ─── Targets coming back from the bot ────────────────────────

// @tpg-kit/board owns this section (its bot-read.ts): the board reads the bot's targets too.
// Re-exported here for this file's importers.
export { targetsFromBot, type ToolTargets } from '@tpg-kit/board';

/** "a and b", "a, b and c". */
export function listWords(items: readonly string[]): string {
  if (items.length <= 1) return items[0] ?? '';
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

// ─── Discord threads ─────────────────────────────────────────

/** A thread's link, the one the board shows. */
export const discordThreadUrl = (guildId: string, threadId: string): string => `https://discord.com/channels/${guildId}/${threadId}`;

/**
 * A thread from what a host pastes: its link (Copy Link in Discord, any of its hosts), a link to a
 * message in it, or its bare id. Only a link says which server it's in.
 */
export function parseThreadLink(text: string): { guildId?: string; threadId: string } | null {
  const value = text.trim();
  if (/^\d{15,}$/.test(value)) return { threadId: value };
  const match = value.match(/^(?:https?:\/\/)?(?:(?:www|ptb|canary)\.)?discord(?:app)?\.com\/channels\/(\d{15,})\/(\d{15,})(?:\/\d{15,})?\/?(?:[?#].*)?$/i);
  return match ? { guildId: match[1], threadId: match[2] } : null;
}

// ─── Which message is which ──────────────────────────────────

export type AnnouncementRole = 'start' | 'end' | 'results' | 'reminder';

const END_NAME = /\b(end|ends|ended|ending|close|closes|closed|closing|over|finish|finished|wrap|wrapped|time'?s up)\b/i;
const START_NAME = /\b(new|start|starts|started|open|opens|begin|begins|go)\b/i;
const usesTargets = (template: string) => /\{(targets|maplink|count|verify)\b/.test(template);

/**
 * What a message is for, from what it says. A message has no kind of its own, so this reads it:
 * results and reminders by their tokens, a round's end by its name (a message about an end still
 * to come, with {end} or {missing} in it, is a heads-up, not the end), and a round's start by
 * its targets or its name. Anything else is a message of its own.
 */
export function announcementRole(announcement: Pick<AnnouncementTemplate, 'name' | 'template'>): AnnouncementRole | null {
  const { name, template } = announcement;
  if (!template.trim()) return null;
  if (isReminderTemplate(template)) return 'reminder';
  if (isResultsTemplate(template)) return 'results';
  if (END_NAME.test(name) && !/\{(end|missing)\b/.test(template)) return 'end';
  if (usesTargets(template) || START_NAME.test(name)) return 'start';
  return null;
}

/** The host's message for that part of a round: the first one that reads as it. */
export function pickAnnouncement<T extends Pick<AnnouncementTemplate, 'name' | 'template'>>(list: readonly T[], role: AnnouncementRole): T | undefined {
  return list.find((announcement) => announcementRole(announcement) === role);
}
