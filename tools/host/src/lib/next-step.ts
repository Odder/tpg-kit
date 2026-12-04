/**
 * What to do next with the round on screen: one main action, and at most one other. It's the
 * same walk for every competition, with or without the TPG bot:
 *
 *   targets → start it (on Discord, or announce it yourself) → it runs → review
 *   → finish it (close, lock, post results, update the board: whichever apply) → the next round
 *
 * A part of finishing that failed is picked up on its own: a results post is still
 * "Post results", and a board that didn't update is "Update board".
 *
 * Pure: the store (roundStep in stores/host-bot) feeds it, and the round bar shows it.
 */

import { listWords } from './bot/rounds';

export type RoundStepId =
  /** No targets yet: the Round page. */
  | 'generate'
  /** Open it on Discord, through the bot (botStartRound). */
  | 'start'
  /** Not on the bot: post the round's announcement (Communications). */
  | 'announce'
  /** Not on the bot: bring the posts in from the thread (Submissions). */
  | 'paste'
  /** Close it on Discord now (botEndRound). */
  | 'end'
  /** All of the end of a round in one go: see `FinishPart` (finishRound). */
  | 'finish'
  /** The published board is behind what's here (republishLiveBoard). */
  | 'updateBoard'
  /** Posts waiting for a look (Review). */
  | 'review'
  | 'lock'
  /** Send the results message to the thread (botPostResults). */
  | 'postResults'
  /** Lock it if it isn't, and move on (startNextRound, then botStartRound when `opensOnBot`). */
  | 'next'
  | 'unlock'
  /** Viewing another round: back to the one being played. */
  | 'current'
  /** A round set up ahead: make it the one being played. */
  | 'makeCurrent';

/** What finishing a round does, in order. Each only when it applies. */
export type FinishPart = 'close' | 'lock' | 'post' | 'board';

export interface RoundStepAction {
  id: RoundStepId;
  label: string;
  /** One plain line to go with it. */
  hint?: string;
  /** 'review': how many posts are waiting. */
  count?: number;
  /** 'end': when it ends by itself, as stored on the round (datetime-local). Absent: it stays open until it's ended. */
  endsAt?: string;
  /** 'next': the round after has targets and this game runs on the bot, so one click opens it there too. */
  opensOnBot?: boolean;
  /** 'start', 'next', 'current': which round number it's about. */
  round?: number;
  /** 'finish': what it does. */
  parts?: FinishPart[];
}

export interface RoundStep {
  primary: RoundStepAction | null;
  secondary: RoundStepAction | null;
}

export interface RoundStepInput {
  round: {
    index: number;
    status: 'active' | 'locked';
    hasTargets: boolean;
    endTime?: string;
    botRoundId?: string;
    resultsPosted?: boolean;
    /** Where it sits: the round being played, or one either side of it. */
    place: 'current' | 'past' | 'future';
  } | null;
  /** The number of the round being played. */
  currentIndex: number | null;
  /** This competition runs on the TPG bot. */
  linked: boolean;
  /** Where the round's bot round stands, or null when it has none, or it isn't known yet. */
  botRoundStatus: 'scheduled' | 'open' | 'closed' | null;
  /** Posts in the round. */
  posts: number;
  /** Posts nobody has decided on yet. */
  postsWaiting: number;
  /** The round "next" moves on to: one set up ahead, or a fresh one. */
  next: { index: number; hasTargets: boolean };
  /** A board is published and isn't finished, so finishing a round updates it. */
  boardPublished: boolean;
  /** That board is behind what's here (it has drifted). */
  boardStale: boolean;
  now: number;
}

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`;

const generate = (): RoundStepAction => ({ id: 'generate', label: 'Generate targets', hint: 'This round has no targets yet.' });
const lock = (): RoundStepAction => ({ id: 'lock', label: 'Lock results', hint: "Freezes this round's results. You can unlock it to fix something." });
const unlock = (): RoundStepAction => ({ id: 'unlock', label: 'Unlock', hint: 'Unfreezes the results so you can fix something.' });
const review = (count: number): RoundStepAction => ({ id: 'review', label: 'Review', count, hint: `${plural(count, 'post')} waiting for a look.` });
const paste = (): RoundStepAction => ({ id: 'paste', label: 'Paste submissions', hint: 'Bring the posts in from the Discord thread.' });
const postResults = (): RoundStepAction => ({ id: 'postResults', label: 'Post results', hint: 'Sends your results message to the thread.' });
const backToCurrent = (index: number | null): RoundStepAction => ({
  id: 'current',
  label: index ? `Back to round ${index}` : 'Back to the current round',
  ...(index ? { round: index } : {}),
});
const updateBoard = (): RoundStepAction => ({ id: 'updateBoard', label: 'Update board', hint: "Your published board is behind what's here." });

const FINISH_WORDS: Record<FinishPart, string> = {
  close: 'closes it on Discord',
  lock: 'locks it',
  post: 'posts the results',
  board: 'updates your board',
};

/**
 * Everything the end of this round would do, in order. Posting needs the round to be
 * the current one: a reopened past round has nothing to render its results from yet.
 */
function finishParts(input: RoundStepInput): FinishPart[] {
  const round = input.round!;
  const onBot = input.linked && !!round.botRoundId;
  const parts: FinishPart[] = [];
  if (onBot && input.botRoundStatus === 'open') parts.push('close');
  parts.push('lock');
  if (onBot && !round.resultsPosted && round.place === 'current') parts.push('post');
  if (input.boardPublished) parts.push('board');
  return parts;
}

/** One step for the end of a round. Nothing but a lock to do, it stays a plain lock. */
function finish(input: RoundStepInput): RoundStepAction {
  const parts = finishParts(input);
  if (parts.length === 1) return lock();
  const words = listWords(parts.map((part) => FINISH_WORDS[part]));
  return { id: 'finish', label: 'Finish round', parts, hint: `${words[0].toUpperCase()}${words.slice(1)}.` };
}

function next(input: RoundStepInput): RoundStepAction {
  const { index, hasTargets } = input.next;
  const opensOnBot = input.linked && hasTargets;
  const hint = opensOnBot
    ? `Round ${index} opens on Discord straight away, with its targets.`
    : input.linked
      ? `Round ${index} starts here. Open it on Discord once it has targets.`
      : `Round ${index} becomes the round being played.`;
  return { id: 'next', label: `Start round ${index}`, round: index, opensOnBot, hint };
}

function end(endTime: string | undefined, now: number): RoundStepAction {
  const end = endTime ? new Date(endTime).getTime() : NaN;
  const hint = !endTime
    ? 'It has no end time, so it stays open until you end it.'
    : Number.isFinite(end) && end > now
      ? 'It also ends by itself at its end time.'
      : 'Its end time has passed. The bot closes it any moment now.';
  return { id: 'end', label: 'End round now', ...(endTime ? { endsAt: endTime } : {}), hint };
}

/** Collecting is over (or isn't the bot's to say): review what's waiting, then lock. */
function settle(input: RoundStepInput, otherwise: RoundStepAction | null): RoundStep {
  return input.postsWaiting > 0 ? { primary: review(input.postsWaiting), secondary: finish(input) } : { primary: finish(input), secondary: otherwise };
}

export function nextRoundStep(input: RoundStepInput): RoundStep {
  const { round } = input;
  if (!round) return { primary: null, secondary: null };
  const onBot = input.linked && !!round.botRoundId;

  // A finished round: its results go out, then the competition moves on.
  if (round.status === 'locked') {
    // Locked here, but still taking posts on Discord: it closes there first, then its results can go.
    if (onBot && input.botRoundStatus === 'open') {
      const endIt: RoundStepAction = {
        ...end(round.endTime, input.now),
        label: 'End round on Discord',
        hint: "It's locked here, but still taking posts on Discord. End it there, then post its results.",
      };
      return { primary: endIt, secondary: round.place === 'current' ? unlock() : backToCurrent(input.currentIndex) };
    }
    const resultsDue = onBot && !round.resultsPosted;
    if (round.place !== 'current') {
      if (resultsDue) return { primary: postResults(), secondary: backToCurrent(input.currentIndex) };
      return input.boardStale
        ? { primary: updateBoard(), secondary: backToCurrent(input.currentIndex) }
        : { primary: backToCurrent(input.currentIndex), secondary: unlock() };
    }
    if (resultsDue) return { primary: postResults(), secondary: next(input) };
    return input.boardStale ? { primary: updateBoard(), secondary: next(input) } : { primary: next(input), secondary: unlock() };
  }

  if (round.place === 'future') {
    return round.hasTargets
      ? {
          primary: { id: 'makeCurrent', label: 'Make this the current round', hint: 'Players play this one next.' },
          secondary: backToCurrent(input.currentIndex),
        }
      : { primary: generate(), secondary: backToCurrent(input.currentIndex) };
  }
  // An unlocked round before the current one: it was reopened to fix something.
  if (round.place === 'past') return { primary: finish(input), secondary: backToCurrent(input.currentIndex) };

  if (input.linked) {
    if (onBot && input.botRoundStatus === 'open') {
      if (!round.hasTargets) return { primary: generate(), secondary: end(round.endTime, input.now) };
      // Finish closes it too. Ending it on its own stays there for reviewing before the lock.
      return { primary: finish(input), secondary: input.postsWaiting > 0 ? review(input.postsWaiting) : end(round.endTime, input.now) };
    }
    if (onBot && input.botRoundStatus === 'closed') return settle(input, null);
    if (onBot && input.botRoundStatus === null) return settle(input, null);
    // Not on Discord yet (or only set to open by itself).
    if (!round.hasTargets) return { primary: generate(), secondary: null };
    const start: RoundStepAction = {
      id: 'start',
      label: `Start round ${round.index}`,
      round: round.index,
      hint: 'Opens it on Discord, with its targets and end time.',
    };
    return { primary: start, secondary: input.posts > 0 ? finish(input) : null };
  }

  // Without the bot, the host posts and pastes.
  if (!round.hasTargets) return { primary: generate(), secondary: null };
  if (input.posts === 0) {
    const ended = !!round.endTime && new Date(round.endTime).getTime() <= input.now;
    return ended
      ? { primary: paste(), secondary: finish(input) }
      : { primary: { id: 'announce', label: 'Announce', hint: "Post the round's announcement, from Communications." }, secondary: paste() };
  }
  return settle(input, paste());
}
