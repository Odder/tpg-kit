// The round bar at the top of every round page: which round is on screen (page
// through them), one line of where it stands, and the ONE thing to do next, with
// at most one other (lib/host/next-step, via roundStep in stores/host-bot). It's
// the same walk with the TPG bot or without it, and it replaces the old separate
// Lock and Start-next buttons that hosts kept mixing up.
//
// Anything that posts to Discord, or can't be taken back, asks first through the
// shared ConfirmDialog, which says exactly what will happen. The rarely used
// round tools (a round set up ahead, delete, discard, the bot's site…) sit in a
// small overflow menu.

import { createMemo, createSignal, For, onSettled, Show } from 'solid-js';
import { useLocation, useNavigate } from '@solidjs/router';
import { Button } from '@tpg-kit/ui';
import { setCardCollapsed } from '@tpg-kit/ui';
import { FlagName } from '@tpg-kit/ui';
import { flagEnabled } from '@tpg-kit/shell/flags';
import { siteApi } from '@tpg-kit/shell/api';
import { mentionedUserIds } from '../lib/bot/rounds';
import type { BotEndPlan, BotFinishPlan, BotStartPlan } from '../lib/bot/plans';
import { republishLiveBoard } from '../lib/leaderboard/republish';
import type { RoundStepAction } from '../lib/next-step';
import { competitorKey } from '@tpg-kit/scoring';
import { messageHasImage } from '@tpg-kit/scoring';
import {
  addRound,
  backToCurrent,
  botLink,
  canDeleteCurrentRound,
  currentRound,
  deleteCurrentRound,
  deleteRound,
  hostNow,
  hostTargets,
  lockRound,
  makeCurrentRound,
  pushHostNotice,
  rounds,
  selectRound,
  startNextRound,
  threadMessages,
  unlockRound,
  viewedRound,
} from '../stores/host';
import {
  botEndPlan,
  botEndRound,
  botFinishPlan,
  botLinkTrouble,
  botPostResults,
  botResultsPlan,
  botSeasonRounds,
  botStartPlan,
  botStartPostFix,
  botStartPostStale,
  botStartRound,
  botSyncState,
  botSyncing,
  botUpdateStartPost,
  dismissStartPostStale,
  finishRound,
  roundStep,
  syncBotNow,
} from '../stores/host-bot';
import type { ParsedThreadMessage } from '@tpg-kit/import';
import { ConfirmDialog, Fact, PostPreview, spanWords, whenWords, type ConfirmRequest } from './ConfirmDialog';
import { askForReview } from './review-request';

// The bot's own site for a round (the site client's bot.siteUrl).
const botSiteUrl = (guildId: string, roundId: string) => siteApi().bot.siteUrl(guildId, roundId);

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`;

function rankPrefix(rank: number): string {
  if (rank === 1) return '🥇';
  if (rank === 2) return '🥈';
  if (rank === 3) return '🥉';
  return `#${rank}`;
}

/** A post that's a submission, or might be: what Review goes through. */
const inQueue = (message: ParsedThreadMessage) => messageHasImage(message) || message.entries.length > 0 || message.source === 'bot';

/** When a plan couldn't be worked out at all. */
const unreachablePlan = (roundId: string): BotStartPlan => ({
  roundId, title: '', targets: [], endsAt: null, lastsMs: undefined, laterStart: null, text: null, textSource: 'none', closesFirst: null, board: null, problems: [],
  blocked: "I couldn't reach the TPG bot just now. Try again in a moment.",
});

type Tone = 'live' | 'done' | 'ahead' | 'idle';
const TONE_DOT: Record<Tone, string> = {
  live: 'bg-accent-green',
  done: 'bg-accent-orange',
  ahead: 'bg-accent-blue',
  idle: 'bg-text-muted',
};

interface MenuItem {
  label: string;
  hint?: string;
  danger?: boolean;
  href?: string;
  run?: () => void;
}

export function NextStepBar() {
  const location = useLocation();
  const navigate = useNavigate();

  const list = createMemo(() => rounds());
  const viewed = createMemo(() => viewedRound());
  const cur = createMemo(() => currentRound());
  const idx = createMemo(() => list().findIndex(r => r.id === viewed()?.id));
  const place = createMemo<'current' | 'past' | 'future'>(() => {
    const r = viewed();
    const c = cur();
    if (!r || !c || r.id === c.id) return 'current';
    return idx() < list().findIndex(each => each.id === c.id) ? 'past' : 'future';
  });
  /** The round "Start round N" moves on to, when one is set up ahead. */
  const upNext = createMemo(() => {
    const at = list().findIndex(r => r.id === cur()?.id);
    return list().slice(at + 1).find(r => r.status !== 'locked');
  });

  const linked = () => flagEnabled('botHook') && !!botLink();
  const botStatus = () => {
    const id = viewed()?.botRoundId;
    return linked() && id ? (botSeasonRounds().find(r => r.id === id)?.status ?? null) : null;
  };

  // A slow clock for "closes in…".
  const [now, setNow] = createSignal(Date.now());
  onSettled(() => {
    const clock = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(clock);
  });

  function go(delta: number) {
    const next = list()[idx() + delta];
    if (next) selectRound(next.id);
  }

  // ─── One line of where the round stands ───

  const counts = createMemo(() => {
    const queue = threadMessages().filter(inQueue);
    return { all: queue.length, waiting: queue.filter(m => !m.reviewed).length };
  });

  const state = createMemo<{ tone: Tone; parts: string[] } | null>(() => {
    const r = viewed();
    if (!r) return null;
    const t = now();
    const { all, waiting } = counts();
    const word = linked() ? 'post' : 'submission';
    const tally = all === 0 ? `no ${word}s yet` : `${plural(all, word)}${waiting ? `, ${waiting} to check` : ''}`;
    const targets = hostTargets.validTargets().length;
    const endMs = r.endTime ? new Date(r.endTime).getTime() : NaN;
    const ends = Number.isFinite(endMs) ? endMs : null;

    if (r.status === 'locked') {
      // Locked here doesn't close it on Discord: while it's open there, that's what to know.
      if (linked() && r.botRoundId && botStatus() === 'open') {
        return { tone: 'live', parts: ['Locked here, still open on Discord', all === 0 ? `no ${word}s` : plural(all, word), ends === null ? 'open until you end it' : ends > t ? `closes in ${spanWords(ends - t)}` : 'closing any moment'] };
      }
      const parts = ['Locked', all === 0 ? `no ${word}s` : plural(all, word)];
      if (linked() && r.botRoundId) parts.push(r.botResultsPosted ? 'results posted' : 'results not posted yet');
      return { tone: 'done', parts };
    }
    if (place() === 'future') return { tone: 'ahead', parts: ['Set up ahead', targets ? plural(targets, 'target') : 'no targets yet'] };
    if (place() === 'past') return { tone: 'idle', parts: ['Unlocked to fix something', tally] };
    if (!targets && !r.botRoundId) return { tone: 'idle', parts: ['No targets yet'] };

    if (linked()) {
      if (!r.botRoundId) return { tone: 'idle', parts: ['Not on Discord yet', ...(all ? [tally] : [])] };
      switch (botStatus()) {
        case 'open':
          return { tone: 'live', parts: ['Open on Discord', tally, ends === null ? 'open until you end it' : ends > t ? `closes in ${spanWords(ends - t)}` : 'closing any moment'] };
        case 'closed':
          return { tone: 'idle', parts: ['Closed on Discord', tally] };
        case 'scheduled':
          return { tone: 'ahead', parts: ['Opens on Discord by itself', tally] };
        default:
          return { tone: 'idle', parts: ['On Discord', tally] };
      }
    }
    const parts = ['Collecting', tally];
    if (ends !== null) parts.push(ends > t ? `ends in ${spanWords(ends - t)}` : `ended ${spanWords(t - ends)} ago`);
    return { tone: 'live', parts };
  });

  /** The bot couldn't be reached on the last try: said in the line, in full on hover. */
  const syncProblem = () => {
    const sync = botSyncState();
    return linked() && sync.kind === 'problem' ? sync.message : null;
  };
  /** The link has nothing left to follow: said plainly, and the fix is on Setup. */
  const trouble = () => {
    const found = linked() ? botLinkTrouble() : null;
    if (!found) return null;
    return found.kind === 'seasonEnded'
      ? { text: `Season ${found.number} has ended on the TPG bot.`, fix: 'Start the next one on Setup' }
      : { text: 'This game has gone from the TPG bot.', fix: 'Disconnect it on Setup' };
  };
  const updatedAgo = () => {
    const sync = botSyncState();
    if (!linked() || sync.kind !== 'synced') return undefined;
    const seconds = Math.max(0, Math.round((now() - sync.at) / 1000));
    return `Updated from the TPG bot ${seconds < 60 ? 'just now' : `${Math.round(seconds / 60)} min ago`}`;
  };

  // ─── The steps ───

  const [ask, setAsk] = createSignal<ConfirmRequest | null>(null);
  const [pending, setPending] = createSignal(false);

  /** A step that only says where to go is a pointer when you're already there. */
  const POINTERS: Partial<Record<RoundStepAction['id'], { path: string; text: string }>> = {
    generate: { path: '/host/round', text: 'No targets yet. Generate them below, or type them in.' },
    announce: { path: '/host/communications', text: "Post the round's announcement: copy it below, into your Discord thread." },
    paste: { path: '/host/submissions', text: 'Bring the posts in: paste your Discord thread below.' },
  };
  const pointer = (action: RoundStepAction | null) => {
    const p = action ? POINTERS[action.id] : undefined;
    return p && location.pathname.startsWith(p.path) ? p.text : null;
  };

  const stepLabel = (action: RoundStepAction) => (action.id === 'review' && action.count ? `${action.label} · ${action.count}` : action.label);

  async function busy(work: () => Promise<unknown> | unknown) {
    setPending(true);
    try {
      await work();
    } finally {
      setPending(false);
    }
  }

  function run(action: RoundStepAction) {
    const r = viewed();
    switch (action.id) {
      case 'generate':
        return navigate('/host/round');
      case 'announce':
        return navigate('/host/communications');
      case 'paste':
        return navigate('/host/submissions');
      case 'review':
        askForReview();
        if (!location.pathname.startsWith('/host/submissions')) navigate('/host/submissions');
        return;
      case 'lock':
        return void busy(lockRound);
      case 'unlock':
        return askUnlock();
      case 'current':
        return backToCurrent();
      case 'makeCurrent':
        return r && void busy(() => makeCurrentRound(r.id));
      case 'next':
        return action.opensOnBot && upNext() ? askNextOnBot(action) : void busy(startNextRound);
      case 'start':
        return askStart();
      case 'end':
        return askEnd();
      case 'finish':
        return askFinish();
      case 'postResults':
        return askResults();
      case 'updateBoard':
        return void busy(updateBoard);
    }
  }

  async function updateBoard() {
    const updated = await republishLiveBoard();
    if (!updated.ok) pushHostNotice({ kind: 'error', text: updated.error });
  }

  /** What starting a round on Discord comes with: the round it closes first, its targets, its end and its words. */
  function StartFacts(props: { plan: BotStartPlan }) {
    const p = () => props.plan;
    return (
      <>
        <Show when={p().closesFirst}>{open => <Fact>{open().title} is still open on Discord. I'll close it first.</Fact>}</Show>
        <Show when={p().targets.length > 0}>
          <Fact>It goes out with its {plural(p().targets.length, 'target')}.</Fact>
        </Show>
        <Show when={p().laterStart}>{at => <Fact>It opens now, not at {whenWords(at())}.</Fact>}</Show>
        <Show when={p().endsAt}>
          {at => <Fact>It ends by itself on {whenWords(at())}, in {spanWords(new Date(at()).getTime() - Date.now())}.</Fact>}
        </Show>
        <Show
          when={p().textSource !== 'none' && p().text}
          fallback={<Fact>No message of yours goes with it, so it just opens.</Fact>}
        >
          {text => <PostPreview label={p().textSource === 'template' ? 'This goes in the thread:' : "The bot posts its own start message:"} text={text()} />}
        </Show>
        <Show when={p().board}><Fact>It also updates your board.</Fact></Show>
      </>
    );
  }

  function askStart() {
    const r = viewed();
    if (!r) return;
    const [plan, setPlan] = createSignal<BotStartPlan | null>(null);
    setAsk({
      title: `Start round ${r.index} on Discord?`,
      loading: () => !plan(),
      body: () => (
        <>
          <p>The bot opens round {r.index} in your thread, and starts taking submissions.</p>
          <StartFacts plan={plan()!} />
        </>
      ),
      problems: () => plan()?.problems ?? [],
      blocked: () => plan()?.blocked ?? null,
      confirmLabel: `Start round ${r.index}`,
      run: () => botStartRound(plan()!),
    });
    botStartPlan().then(setPlan, () => setPlan(unreachablePlan(r.id)));
  }

  function askNextOnBot(action: RoundStepAction) {
    const from = cur();
    const target = upNext();
    if (!from || !target) return;
    const [plan, setPlan] = createSignal<BotStartPlan | null>(null);
    const opens = () => !!plan() && !plan()!.blocked;
    setAsk({
      title: `Start round ${action.round}?`,
      loading: () => !plan(),
      body: () => (
        <>
          <p>
            Round {action.round} becomes the round being played
            <Show when={opens()} fallback=".">, and the bot opens it in your thread straight away.</Show>
          </p>
          <Show
            when={opens()}
            fallback={<Fact>I can't open it on Discord: {plan()!.blocked} It starts here, and you can open it on Discord from this bar after.</Fact>}
          >
            <StartFacts plan={plan()!} />
          </Show>
        </>
      ),
      problems: () => (opens() ? plan()!.problems : []),
      confirmLabel: `Start round ${action.round}`,
      run: async () => {
        await startNextRound();
        const p = plan();
        if (p && !p.blocked && hostNow.currentRound()?.id === p.roundId) await botStartRound(p);
      },
    });
    botStartPlan(target.id).then(setPlan, () => setPlan(unreachablePlan(target.id)));
  }

  function askEnd() {
    const r = viewed();
    if (!r) return;
    const [plan, setPlan] = createSignal<BotEndPlan | null>(null);
    setAsk({
      title: `End round ${r.index} on Discord?`,
      loading: () => !plan(),
      body: () => (
        <>
          <p>
            The bot closes {plan()!.closes?.title ?? `round ${r.index}`} now. Anything posted after this counts as late.
          </p>
          <Show
            when={plan()!.textSource !== 'none' && plan()!.text}
            fallback={
              <Fact>
                {plan()!.textSource === 'bot'
                  ? "No message of yours goes with it. The bot posts its own closing line, with the round's submission count."
                  : 'No message of yours goes with it, so it just closes.'}
              </Fact>
            }
          >
            {text => <PostPreview label={plan()!.textSource === 'template' ? 'This goes in the thread:' : "The bot posts its own closing line, with the count as it stands here:"} text={text()} />}
          </Show>
        </>
      ),
      problems: () => plan()?.problems ?? [],
      blocked: () => plan()?.blocked ?? null,
      confirmLabel: 'End it now',
      // Exactly the words shown: the host's, or none of theirs (the bot adds its own if it has them on).
      run: () => botEndRound(plan()!.textSource === 'template' ? plan()!.text! : ''),
    });
    botEndPlan().then(setPlan, () => setPlan({ closes: null, text: null, textSource: 'none', problems: [], blocked: "I couldn't reach the TPG bot just now. Try again in a moment." }));
  }

  /** What finishing does, part by part, in the order it does it. */
  function FinishFacts(props: { plan: BotFinishPlan }) {
    const p = () => props.plan;
    return (
      <>
        <Show when={p().close}>
          {close => (
            <>
              <Fact>The bot closes {close().closes?.title ?? `round ${p().index}`} on Discord. Anything posted after this counts as late.</Fact>
              <Show
                when={close().textSource !== 'none' && close().text}
                fallback={
                  <Fact>
                    {close().textSource === 'bot'
                      ? "No message of yours goes with it. The bot posts its own closing line, with the round's submission count."
                      : 'No message of yours goes with it, so it just closes.'}
                  </Fact>
                }
              >
                {text => <PostPreview label={close().textSource === 'template' ? 'This goes in the thread as it closes:' : 'The bot posts its own closing line, with the count as it stands here:'} text={text()} />}
              </Show>
            </>
          )}
        </Show>
        <Fact>I lock its results, so they're final. You can unlock it to fix something.</Fact>
        <Show when={p().results}>
          {results => (
            <>
              <PostPreview label="Then your results go in the thread:" text={results().text} />
              <Show when={mentionedUserIds(results().text).length > 0}>
                <Fact>It pings the {plural(mentionedUserIds(results().text).length, 'player')} it mentions.</Fact>
              </Show>
            </>
          )}
        </Show>
        <Show when={p().board}>
          {board => <Fact>Your board at /leaderboard/{board().slug} updates with them.</Fact>}
        </Show>
      </>
    );
  }

  function askFinish() {
    const r = viewed();
    if (!r) return;
    const [plan, setPlan] = createSignal<BotFinishPlan | null>(null);
    setAsk({
      title: `Finish round ${r.index}?`,
      loading: () => !plan(),
      body: () => <FinishFacts plan={plan()!} />,
      problems: () => plan()?.problems ?? [],
      blocked: () => plan()?.blocked ?? null,
      confirmLabel: 'Finish round',
      run: () => finishRound(plan()!),
    });
    void botFinishPlan().then(setPlan);
  }

  function askResults() {
    const plan = botResultsPlan();
    const pings = plan.text ? mentionedUserIds(plan.text).length : 0;
    setAsk({
      title: `Post the results of ${plan.title || 'this round'}?`,
      body: () => (
        <>
          <Show when={plan.text} fallback={<p>Your results message goes in the thread.</p>}>
            {text => <PostPreview label="This goes in the thread:" text={text()} />}
          </Show>
          <Show when={pings > 0}>
            <Fact>It pings the {plural(pings, 'player')} it mentions.</Fact>
          </Show>
          <Fact>A round gets one results post. You can fix it afterwards from Communications.</Fact>
        </>
      ),
      problems: () => plan.problems,
      blocked: () => plan.blocked,
      confirmLabel: 'Post results',
      run: () => botPostResults(plan.botRoundId!, plan.text!),
    });
  }

  // ─── A start post that shows old targets ───

  const staleStart = () => (linked() ? botStartPostStale() : null);
  const staleWords = (stale: { index: number; words: 'host' | 'bot' | 'none' }) => {
    const changed = `Round ${stale.index} has new targets, and the bot has them.`;
    switch (stale.words) {
      case 'host':
        return `${changed} Your start post in the thread still shows the old ones, though.`;
      case 'bot':
        return `${changed} The bot's own start post in the thread still shows the old ones, though. Let players know from Communications.`;
      default:
        return `${changed} No start post went out from here, so if players saw the old ones, let them know from Communications.`;
    }
  };

  function askStartPostFix() {
    const r = viewed();
    if (!r) return;
    const fix = botStartPostFix();
    setAsk({
      title: 'Update the start post?',
      body: () => (
        <>
          <Show when={fix.text}>{text => <PostPreview label={`Round ${r.index}'s start post in the thread changes to say:`} text={text()} />}</Show>
          <Fact>The bot allows 5 edits to a post, so check it reads right first.</Fact>
          <Fact>An edit doesn't ping anyone again.</Fact>
        </>
      ),
      blocked: () => fix.blocked,
      confirmLabel: 'Update the start post',
      run: () => botUpdateStartPost(fix.botRoundId, fix.text!),
    });
  }

  function askUnlock(target = viewed()) {
    if (!target) return;
    setAsk({
      title: `Unlock round ${target.index}?`,
      body: () => (
        <>
          <p>Its results unfreeze so you can fix something. Lock it again and they're worked out again.</p>
          <Show when={linked() && target.botResultsPosted}>
            <Fact>The results already posted on Discord stay as they are. You can fix that post from Communications.</Fact>
          </Show>
        </>
      ),
      confirmLabel: 'Unlock',
      run: () => unlockRound(target.id),
    });
  }

  function askDelete() {
    const r = viewed();
    if (!r) return;
    const isCurrent = place() === 'current';
    setAsk({
      title: isCurrent ? `Discard round ${r.index}?` : `Delete round ${r.index}?`,
      body: () => (
        <p>
          {isCurrent
            ? `Its targets and submissions are deleted, and you go back to round ${r.index - 1}. This can't be undone.`
            : `Round ${r.index}${r.name ? ` (${r.name})` : ''} and everything set up for it are deleted. This can't be undone.`}
        </p>
      ),
      confirmLabel: isCurrent ? 'Discard it' : 'Delete it',
      danger: true,
      run: () => (isCurrent ? deleteCurrentRound() : deleteRound(r.id)),
    });
  }

  // ─── The overflow menu: what's rarely needed ───

  const [menuOpen, setMenuOpen] = createSignal(false);
  const menu = createMemo<MenuItem[]>(() => {
    const r = viewed();
    if (!r) return [];
    const step = roundStep();
    const shown = new Set([step.primary?.id, step.secondary?.id]);
    const items: MenuItem[] = [];
    const active = r.status === 'active';
    if (active && place() !== 'current' && !shown.has('makeCurrent')) {
      items.push({ label: 'Make this the current round', hint: 'Players play this one next.', run: () => void busy(() => makeCurrentRound(r.id)) });
    }
    if (active && place() === 'current' && !shown.has('lock')) {
      items.push({ label: 'Lock results now', hint: "Freezes this round's results. You can unlock it again.", run: () => void busy(lockRound) });
    }
    if (active && linked() && botStatus() === 'open' && !shown.has('end')) {
      items.push({ label: 'End round on Discord', hint: 'Closes it there without locking it, so you can review what came in.', run: askEnd });
    }
    if (!active && !shown.has('unlock')) items.push({ label: `Unlock round ${r.index}`, hint: 'Unfreezes the results so you can fix something.', run: () => askUnlock(r) });
    items.push({
      label: 'Set up a round ahead',
      hint: 'Adds a round after the last one, to get it ready early.',
      run: () => selectRound(addRound().id),
    });
    if (linked()) {
      items.push({ label: botSyncing() ? 'Updating…' : 'Update from the TPG bot now', hint: updatedAgo(), run: () => void syncBotNow() });
      const link = botLink();
      if (link && r.botRoundId) items.push({ label: "Open this round on the bot's site", href: botSiteUrl(link.guildId, r.botRoundId) });
    }
    if (active && place() !== 'current') items.push({ label: `Delete round ${r.index}`, danger: true, run: askDelete });
    if (place() === 'current' && canDeleteCurrentRound()) items.push({ label: `Discard round ${r.index}`, hint: 'For a round made by accident.', danger: true, run: askDelete });
    return items;
  });

  const step = () => roundStep();

  return (
    <div class="rounded-xl bg-bg-tertiary/40 border border-white/10 px-3 py-2.5 space-y-2">
      {/* Which round: page through the timeline */}
      <div class="flex items-center justify-between gap-2">
        <div class="flex items-center gap-1 min-w-0">
          <button
            class="p-1 rounded text-text-muted hover:text-text-primary hover:bg-white/10 disabled:opacity-30 disabled:hover:bg-transparent"
            onClick={() => go(-1)}
            disabled={idx() <= 0}
            title="Previous round"
            aria-label="Previous round"
          >
            <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M15 19l-7-7 7-7" /></svg>
          </button>
          <div class="text-sm font-semibold text-text-primary tabular-nums whitespace-nowrap">
            Round {viewed()?.index ?? 1}
            {/* "…of the rounds set up so far": the LAST round's number, not the
                count, so a season continuing at R326 reads "Round 326 / 327". */}
            <span class="text-text-muted font-normal"> / {list()[list().length - 1]?.index ?? 1}</span>
          </div>
          <button
            class="p-1 rounded text-text-muted hover:text-text-primary hover:bg-white/10 disabled:opacity-30 disabled:hover:bg-transparent"
            onClick={() => go(1)}
            disabled={idx() >= list().length - 1}
            title="Next round"
            aria-label="Next round"
          >
            <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 5l7 7-7 7" /></svg>
          </button>
        </div>

        <Show when={menu().length > 0}>
          <div class="relative flex-shrink-0">
            <button
              class="p-1 rounded text-text-muted hover:text-text-primary hover:bg-white/10"
              title="More round options"
              aria-label="More round options"
              aria-expanded={menuOpen() ? 'true' : 'false'}
              onClick={() => setMenuOpen(open => !open)}
            >
              <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="3" d="M5 12h.01M12 12h.01M19 12h.01" /></svg>
            </button>
            <Show when={menuOpen()}>
              <div class="fixed inset-0 z-30" onClick={() => setMenuOpen(false)} />
              <div class="absolute right-0 top-full mt-1 z-40 w-64 py-1 rounded-lg border border-white/10 bg-bg-secondary shadow-xl" role="menu">
                <For each={menu()}>
                  {item => {
                    const inner = (
                      <>
                        <div class={`text-xs ${item.danger ? 'text-accent-red' : 'text-text-primary'}`}>{item.label}</div>
                        <Show when={item.hint}><div class="text-[10px] text-text-muted">{item.hint}</div></Show>
                      </>
                    );
                    return item.href ? (
                      <a class="block px-3 py-1.5 hover:bg-white/5 transition-colors" role="menuitem" href={item.href} target="_blank" rel="noreferrer noopener" onClick={() => setMenuOpen(false)}>
                        {inner}
                      </a>
                    ) : (
                      <button class="w-full text-left px-3 py-1.5 hover:bg-white/5 transition-colors" role="menuitem" onClick={() => { setMenuOpen(false); item.run?.(); }}>
                        {inner}
                      </button>
                    );
                  }}
                </For>
              </div>
            </Show>
          </div>
        </Show>
      </div>

      {/* Where it stands, in one line */}
      <Show when={state()}>
        {line => (
          <div class="flex items-start gap-1.5 px-1 text-[11px] leading-snug text-text-secondary" title={updatedAgo()}>
            <span class={`mt-[5px] w-1.5 h-1.5 rounded-full flex-shrink-0 ${TONE_DOT[line().tone]}`} />
            <span class="min-w-0">
              {line().parts.join(' · ')}
              <Show when={syncProblem()}>
                {message => <span class="text-accent-orange" title={message()}> · can't reach the TPG bot</span>}
              </Show>
              <Show when={trouble()}>
                {found => (
                  <span class="text-accent-orange">
                    {' · '}{found().text}{' '}
                    <button
                      type="button"
                      class="underline hover:text-text-primary"
                      onClick={() => {
                        setCardCollapsed('host_setup_bot', false);
                        navigate('/host/setup');
                      }}
                    >
                      {found().fix}
                    </button>
                  </span>
                )}
              </Show>
            </span>
          </div>
        )}
      </Show>

      {/* The start post on Discord still shows targets the round no longer has */}
      <Show when={staleStart()}>
        {stale => (
          <div class="flex items-start gap-2 rounded-lg bg-accent-orange/10 border border-accent-orange/30 px-2.5 py-2 text-[11px] text-accent-orange">
            <div class="min-w-0 flex-1 space-y-1.5">
              <p>{staleWords(stale())}</p>
              <Show when={stale().words === 'host'}>
                <Button size="sm" variant="secondary" disabled={pending()} onClick={askStartPostFix}>
                  Update the start post
                </Button>
              </Show>
            </div>
            <button type="button" class="flex-shrink-0 text-text-muted hover:text-text-primary" title="Dismiss" aria-label="Dismiss" onClick={dismissStartPostStale}>
              <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12" /></svg>
            </button>
          </div>
        )}
      </Show>

      {/* The next step, and at most one other */}
      <Show when={step().primary}>
        {primary => (
          <div class="space-y-1.5">
            <div class="flex items-center gap-2">
              <Show
                when={!pointer(primary())}
                fallback={
                  <p class="flex-1 flex items-start gap-1.5 px-1 text-[11px] text-accent-blue">
                    <svg class="w-3.5 h-3.5 mt-px flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 14l-7 7m0 0l-7-7m7 7V3" /></svg>
                    <span>{pointer(primary())}</span>
                  </p>
                }
              >
                <Button size="sm" class="flex-1" disabled={pending()} onClick={() => run(primary())} title={primary().hint}>
                  {stepLabel(primary())}
                </Button>
              </Show>
              <Show when={step().secondary}>
                {secondary => (
                  <Show when={!pointer(secondary())}>
                    <Button size="sm" variant="secondary" class="flex-shrink-0" disabled={pending()} onClick={() => run(secondary())} title={secondary().hint}>
                      {stepLabel(secondary())}
                    </Button>
                  </Show>
                )}
              </Show>
            </div>
            <Show when={!pointer(primary()) && primary().hint}>
              <p class="px-1 text-[11px] text-text-muted leading-snug">{primary().hint}</p>
            </Show>
          </div>
        )}
      </Show>

      {/* A locked round's recap, and its results */}
      <Show when={viewed()?.outcome?.summary}>
        {summary => <div class="text-[11px] leading-relaxed text-text-secondary px-1">{summary()}</div>}
      </Show>
      <Show when={viewed()?.status === 'locked' && (viewed()?.outcome?.rows.length ?? 0) > 0 && viewed()?.outcome}>
        {outcome => (
        <details class="px-1 group">
          <summary class="flex items-center gap-1 text-[11px] text-text-muted cursor-pointer hover:text-text-secondary list-none">
            <svg class="w-3 h-3 transition-transform group-open:rotate-90" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 5l7 7-7 7" /></svg>
            Round {viewed()?.index} results ({outcome().rows.length})
          </summary>
          <div class="mt-1 space-y-0.5 max-h-48 overflow-y-auto">
            <For each={outcome().rows}>
              {row => {
                // Competitor identity is keyed on stable player ids.
                const out = createMemo(() => outcome().eliminated.includes(competitorKey(row.playerIds ?? [])));
                return (
                  <div class={`flex items-center justify-between gap-2 text-[11px] px-1.5 py-0.5 rounded ${out() ? 'opacity-50' : ''}`}>
                    <span class="flex items-center gap-1.5 min-w-0">
                      <span class="w-6 flex-shrink-0">{rankPrefix(row.rank)}</span>
                      <span class="truncate text-text-primary"><FlagName text={row.name} /></span>
                      <Show when={out()}><span class="text-accent-red text-[10px]">out</span></Show>
                    </span>
                    <span class="font-semibold text-accent-green flex-shrink-0">{row.points.toLocaleString('en-US')}</span>
                  </div>
                );
              }}
            </For>
          </div>
        </details>
        )}
      </Show>

      <ConfirmDialog request={ask()} onClose={() => setAsk(null)} />
    </div>
  );
}
