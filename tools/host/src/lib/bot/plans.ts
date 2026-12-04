/**
 * What starting, ending or posting results for a round on the bot would do, worked out before it
 * does, so the host sees exactly that in the confirm. Pure: the store gathers the inputs (the round,
 * the host's rendered message, what the bot would say itself) and runs the plan.
 *
 * `problems` are worth knowing and don't stop anything. `blocked` is why it can't go at all.
 */
import type { GeneratedTarget } from '@tpg-kit/targets';
import { BOT_MAX_LASTS_MS, botRoundTitle, botTargets, lastsMsUntil, type BotTarget } from './rounds';

/** Whose words go out: the host's message from Communications, the bot's own, or nothing. */
export type PlanTextSource = 'template' | 'bot' | 'none';

export type BotRoundStatus = 'scheduled' | 'open' | 'closed';

/** What the bot would say itself, and whether the game has it on. Null when it couldn't be asked. */
export type BotOwnPost = { on: boolean; text: string } | null;

export interface PlanRound {
  id: string;
  index: number;
  name?: string;
  status: 'active' | 'locked';
  startTime?: string;
  endTime?: string;
  botRoundId?: string;
  botResultsPosted?: true;
}

// ─── Starting a round ────────────────────────────────────────

export interface BotStartPlan {
  /** The round this is for. Starting refuses once the tab shows another. */
  roundId: string;
  title: string;
  targets: BotTarget[];
  /** When it ends by itself (an ISO time), or null when it stays open until it's ended. */
  endsAt: string | null;
  /** From when the plan was made. Starting works it out again from `endsAt`, at the moment it goes. */
  lastsMs: number | undefined;
  /** The round's start time here, when it's still to come. Starting opens it now all the same. */
  laterStart: string | null;
  /** What goes in the thread. For 'bot' it's the bot's own message, which it writes itself when the round opens. */
  text: string | null;
  textSource: PlanTextSource;
  /** A round still open on the bot, which starting this one closes first. */
  closesFirst: { id: string; title: string } | null;
  /** The published board that gets the round's target, when there's one to update. */
  board: { slug: string } | null;
  problems: string[];
  blocked: string | null;
}

export interface StartPlanInput {
  round: PlanRound;
  isCurrent: boolean;
  linked: boolean;
  targets: readonly GeneratedTarget[];
  /** Where the round this one is linked to stands on the bot, if it's linked to one. */
  botRoundStatus: BotRoundStatus | null;
  /** Another round open on the bot. */
  otherOpen: { id: string; title: string } | null;
  /** The host's start message rendered for this round, or null when they don't have one. */
  template: string | null;
  botPost: BotOwnPost;
  /** The published board to update, when there's one to update. */
  board: { slug: string } | null;
  /** Why the board can't be updated, when it can't. */
  boardRefusal: string | null;
  now: number;
}

/** A datetime-local end time as an instant, if it's one the bot can go by: still to come, and within a year. */
function endsAtOf(endTime: string | undefined, now: number): string | null {
  const lastsMs = lastsMsUntil(endTime, now);
  return lastsMs ? new Date(now + lastsMs).toISOString() : null;
}

const tooFarOff = (endTime: string, now: number) => new Date(endTime).getTime() - now > BOT_MAX_LASTS_MS;

function startBlocked(input: StartPlanInput): string | null {
  const { round } = input;
  if (!input.linked) return "This competition isn't connected to the TPG bot.";
  if (round.status === 'locked') return `Round ${round.index} is locked.`;
  if (!input.isCurrent) return `Round ${round.index} isn't the round being played. Make it the current round first.`;
  if (round.botRoundId && input.botRoundStatus === 'open') return `Round ${round.index} is already open on Discord.`;
  if (round.botRoundId && input.botRoundStatus === 'scheduled') return `Round ${round.index} is already set to open on Discord by itself.`;
  if (round.botRoundId && input.botRoundStatus === 'closed') return `Round ${round.index} has already been on Discord, and it's closed there now.`;
  return null;
}

export function buildStartPlan(input: StartPlanInput): BotStartPlan {
  const { round, now } = input;
  const endsAt = endsAtOf(round.endTime, now);
  const problems: string[] = [];
  if (input.targets.length === 0) problems.push('No targets yet.');
  if (!round.endTime) problems.push('No end time: it stays open until you end it.');
  else if (!endsAt && tooFarOff(round.endTime, now))
    problems.push('Its end time is more than a year away, which is longer than the bot will wait: it stays open until you end it.');
  else if (!endsAt) problems.push('Its end time has passed: it stays open until you end it.');

  let text: string | null = null;
  let textSource: PlanTextSource = 'none';
  if (input.template?.trim()) {
    text = input.template;
    textSource = 'template';
  } else if (input.botPost?.on) {
    text = input.botPost.text;
    textSource = 'bot';
  } else if (!input.botPost) {
    problems.push("I couldn't ask the bot what it would post. It posts its own start message if the game has that on.");
  }
  if (input.boardRefusal) problems.push(input.boardRefusal);

  const startsAt = round.startTime ? new Date(round.startTime).getTime() : NaN;
  return {
    roundId: round.id,
    title: botRoundTitle(round),
    targets: botTargets(input.targets),
    endsAt,
    lastsMs: endsAt ? new Date(endsAt).getTime() - now : undefined,
    laterStart: Number.isFinite(startsAt) && startsAt > now ? round.startTime! : null,
    text,
    textSource,
    closesFirst: input.otherOpen,
    board: input.boardRefusal ? null : input.board,
    problems,
    blocked: startBlocked(input),
  };
}

// ─── Ending a round ──────────────────────────────────────────

export interface BotEndPlan {
  /** The round on the bot this closes: the game's open one. */
  closes: { id: string; title: string } | null;
  /**
   * What goes in the thread. For 'bot' it's the bot's own closing line with the round's count as
   * it stands here, or null when that count isn't known here: the bot fills it in when it closes.
   */
  text: string | null;
  textSource: PlanTextSource;
  problems: string[];
  blocked: string | null;
}

export interface EndPlanInput {
  linked: boolean;
  /** The round on screen's bot round, if it has one. */
  botRoundId: string | undefined;
  /** The game's open round on the bot, if there is one. */
  open: { id: string; title: string } | null;
  template: string | null;
  botPost: BotOwnPost;
  /** How many posts the bot would count for the round on screen, as of the last sync. */
  submissions: number;
}

/**
 * The bot's sample closing line, with a real count in place of its example one. Null when the
 * line has no count this can find: then it's described, never shown with a made-up number.
 */
export function withSubmissionCount(text: string, count: number): string | null {
  const pattern = /\bwith \d+ submissions?\b/;
  return pattern.test(text) ? text.replace(pattern, `with ${count} ${count === 1 ? 'submission' : 'submissions'}`) : null;
}

export function buildEndPlan(input: EndPlanInput): BotEndPlan {
  const problems: string[] = [];
  let blocked: string | null = null;
  if (!input.linked) blocked = "This competition isn't connected to the TPG bot.";
  else if (!input.open) blocked = "There's no round open on the bot.";
  else if (input.open.id !== input.botRoundId) problems.push(`The round open on the bot is ${input.open.title}, which isn't the one on screen.`);

  let text: string | null = null;
  let textSource: PlanTextSource = 'none';
  if (input.template?.trim()) {
    text = input.template;
    textSource = 'template';
  } else if (input.botPost?.on) {
    // Its count is only this round's when the round it closes is the one on screen.
    text = input.open && input.open.id === input.botRoundId ? withSubmissionCount(input.botPost.text, input.submissions) : null;
    textSource = 'bot';
  } else if (!input.botPost && !blocked) {
    problems.push("I couldn't ask the bot what it would post. It posts its own closing message if the game has that on.");
  }
  return { closes: input.open, text, textSource, problems, blocked };
}

// ─── Finishing a round ───────────────────────────────────────

/**
 * Everything the end of a round does, worked out before any of it happens: close it on Discord
 * if it's still open, lock it, post the results, update the board. Each part only if it applies.
 */
export interface BotFinishPlan {
  roundId: string;
  index: number;
  botRoundId: string | null;
  /** Closing it on Discord first, when it's still open there. */
  close: BotEndPlan | null;
  /** Posts waiting for a look now. Any more turning up as it closes stops it before the lock. */
  waiting: string[];
  /** The results post, when the round is on the bot and hasn't had one. */
  results: { text: string; title: string } | null;
  /** The published board to update, when there's one to update. */
  board: { slug: string } | null;
  problems: string[];
  blocked: string | null;
}

export interface FinishPlanInput {
  round: PlanRound;
  /** Only the round being played can have its results rendered before it's locked. */
  isCurrent: boolean;
  linked: boolean;
  /** Set only when this round is the one still open on the bot. */
  close: BotEndPlan | null;
  /** The host's results message rendered for this round. */
  template: string | null;
  waiting: readonly string[];
  board: { slug: string } | null;
  /** Why the board can't be updated, when it can't. */
  boardRefusal: string | null;
}

export function buildFinishPlan(input: FinishPlanInput): BotFinishPlan {
  const { round } = input;
  const problems: string[] = [...(input.close?.problems ?? [])];
  const count = input.waiting.length;
  if (count > 0) {
    problems.push(
      count === 1
        ? '1 post is still waiting for a look. If you finish now, it counts as it stands.'
        : `${count} posts are still waiting for a look. If you finish now, they count as they stand.`,
    );
  }
  const resultsDue = input.linked && !!round.botRoundId && !round.botResultsPosted && input.isCurrent;
  const text = resultsDue && input.template?.trim() ? input.template : null;
  if (resultsDue && !text)
    problems.push("You don't have a results message yet, so nothing goes in the thread. Add one in Communications, then post it from here.");
  if (input.boardRefusal) problems.push(input.boardRefusal);
  return {
    roundId: round.id,
    index: round.index,
    botRoundId: round.botRoundId ?? null,
    close: input.close,
    waiting: [...input.waiting],
    results: text ? { text, title: botRoundTitle(round) } : null,
    board: input.boardRefusal ? null : input.board,
    problems,
    blocked: round.status === 'locked' ? `Round ${round.index} is already locked.` : (input.close?.blocked ?? null),
  };
}

// ─── Posting results ─────────────────────────────────────────

export interface BotResultsPlan {
  roundId: string;
  botRoundId: string | null;
  title: string;
  text: string | null;
  /** Its results are in the thread already. A fix goes through `botEditPost('results', …)`. */
  posted: boolean;
  problems: string[];
  blocked: string | null;
}

export interface ResultsPlanInput {
  round: PlanRound;
  linked: boolean;
  botRoundStatus: BotRoundStatus | null;
  /** The host's results message rendered for this round. */
  template: string | null;
}

export function buildResultsPlan(input: ResultsPlanInput): BotResultsPlan {
  const { round } = input;
  const text = input.template?.trim() ? input.template : null;
  const posted = !!round.botResultsPosted;
  let blocked: string | null = null;
  if (!input.linked) blocked = "This competition isn't connected to the TPG bot.";
  else if (!round.botRoundId) blocked = `Round ${round.index} wasn't on the bot.`;
  else if (round.status !== 'locked') blocked = 'Lock the round first, so the results are final.';
  else if (input.botRoundStatus === 'open') blocked = `Round ${round.index} is still open on Discord. End it first.`;
  else if (!text) blocked = "You don't have a results message yet. Add one in Communications.";
  else if (posted) blocked = "You've posted this round's results already. You can still fix that post.";
  return { roundId: round.id, botRoundId: round.botRoundId ?? null, title: botRoundTitle(round), text, posted, problems: [], blocked };
}
