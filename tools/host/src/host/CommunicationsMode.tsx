import { createSignal, createMemo, Show, For } from 'solid-js';
import { Button } from '@tpg-kit/ui';
import {
  currentRound,
  viewedRound,
  setRoundTimes,
  announcements,
  addAnnouncement,
  removeAnnouncement,
  announcementExtrasFor,
  defaultAnnouncement,
  reminderAnnouncement,
  resultsAnnouncement,
  blankAnnouncement,
  messageTargetsFor,
  renderRoundAnnouncement,
  roster,
  botLink,
  missingPlayers,
  players,
} from '../stores/host';
import { botAnnounce, botEditPost, botRemind, botSeasonRounds } from '../stores/host-bot';
import { announcementRole, botOffers, reminderPeople, type BotOffer } from '../lib/bot/rounds';
import { flagEnabled } from '@tpg-kit/shell/flags';
import { NextStepBar } from './NextStepBar';
import { AnnouncementModal } from './AnnouncementModal';
import { DiscordPreview, PreviewToggle, RawPreview } from './DiscordPreview';
import { ConfirmDialog, Fact, PostPreview, whenWords, type ConfirmRequest } from './ConfirmDialog';
import { splitDiscordMessages } from '@tpg-kit/format';
import { copyToClipboard } from '@tpg-kit/browser';
import type { GeneratedTarget } from '@tpg-kit/targets';
import type { AnnouncementTemplate } from '@tpg-kit/scoring';

/** One way a message can go through the bot, as the page offers it. */
interface BotAction {
  id: BotOffer;
  label: string;
  hint: string;
  disabled?: boolean;
  ask: () => ConfirmRequest;
}

/** The bot's post a message of each kind fixes, in words. */
const POST_NAME = { start: 'start', end: 'closing', results: 'results' } as const;

/**
 * Communications: the messages that go to Discord. One tab per announcement
 * (round posts, reminders, shoutouts) and a live Discord-style preview. Without
 * the TPG bot the host copies them; with it, the round bar sends the start, end
 * and results messages, and this page sends reminders, other posts and fixes.
 */
export function CommunicationsMode() {
  const [activeAnnId, setActiveAnnId] = createSignal<string | null>(null);
  const [annEditorOpen, setAnnEditorOpen] = createSignal(false);
  const [annRawView, setAnnRawView] = createSignal(false);
  const [addMenuOpen, setAddMenuOpen] = createSignal(false);
  const [copied, setCopied] = createSignal<string | null>(null);
  let copiedTimer: ReturnType<typeof setTimeout> | undefined;

  // Default templates the host can drop in — the three named ones plus a blank
  // custom message. They're seeded into every context; this is how to re-add one
  // (or spin up an extra) rather than an "alternative to a new message".
  const TEMPLATES: { label: string; hint: string; make: () => AnnouncementTemplate; edit?: boolean }[] = [
    { label: 'New round', hint: 'The stock round announcement with {targets}.', make: () => defaultAnnouncement('New round') },
    { label: 'Submission reminder', hint: '{missing} lists everyone who hasn’t submitted yet.', make: () => reminderAnnouncement('Reminder') },
    { label: 'Results', hint: '{podium}/{winner}/{results} from this round’s leaderboard.', make: () => resultsAnnouncement('Results'), edit: true },
    { label: 'Blank message', hint: 'An empty message to write from scratch.', make: () => blankAnnouncement(), edit: true },
  ];

  function addFromTemplate(t: (typeof TEMPLATES)[number]) {
    const fresh = addAnnouncement(t.make());
    setActiveAnnId(fresh.id);
    setAddMenuOpen(false);
    if (t.edit) setAnnEditorOpen(true);
  }

  function flashCopied(what: string) {
    setCopied(what);
    clearTimeout(copiedTimer);
    copiedTimer = setTimeout(() => setCopied(null), 1500);
  }

  /** The announcement whose preview/copy is showing (first as fallback). */
  const activeAnnouncement = createMemo(() => {
    const list = announcements();
    return list.find((x) => x.id === activeAnnId()) ?? list[0];
  });

  // ─── Which round the message is about ───
  // The globally VIEWED round — the same one the RoundsBar (below) and the Round
  // page page through — so navigating to round 5 anywhere shows round 5 here.
  const selectedRound = viewedRound;
  const isCurrentSelected = () => selectedRound()?.id === currentRound()?.id;

  // The selected round's REAL targets. For the round on screen that's the Round
  // Target card — the round's authoritative targets, whether they were generated
  // or typed in. Overriding one there overrides it here too. A past circle round
  // keeps its radius. (stores/host renders the message, for the bot too.)
  const realTargets = createMemo<GeneratedTarget[]>(() => messageTargetsFor(selectedRound()));

  /** Whether an announcement's copy depends on the round's targets ({targets}/{maplink}). */
  const usesTargets = (a?: AnnouncementTemplate) => !!a && (a.template.includes('{targets') || a.template.includes('{maplink'));

  // The ACTIVE announcement is a "sample" only when it needs targets that don't
  // exist yet — then the preview shows sample targets to convey the shape, and
  // copying is held back (you shouldn't post a round with no target). Everything
  // else (reminders, results, custom notes) renders with REAL values and copies
  // freely, so the host can communicate mid-round.
  const activeIsSample = () => usesTargets(activeAnnouncement()) && realTargets().length === 0;

  const extras = createMemo(() => announcementExtrasFor(selectedRound()));

  // Always rendered with REAL values — the live roster feeds {missing}, the live
  // leaderboard {podium}/{winner}/{results}, and {maplink} is shortened once it can
  // be. Believable samples stand in for targets the round doesn't have yet, purely
  // so the preview conveys the template's shape.
  /** The active announcement split into Discord-sized messages (one entry = one message). */
  const announcementParts = createMemo(() => splitDiscordMessages(renderRoundAnnouncement(selectedRound(), activeAnnouncement(), { samples: true })));

  /** Any announcement referencing the round end shows the shared time input. */
  const anyUsesEnd = createMemo(() => announcements().some((x) => x.template.includes('{end') || x.targetLine.includes('{end')));

  /** The active announcement is a reminder — show who {missing} resolves to. */
  const usesMissing = createMemo(() => activeAnnouncement()?.template.includes('{missing') ?? false);

  /** Missing players {missing} skips because they opted out of pings (Setup). */
  const mutedMissing = createMemo(() => (extras().missingPlayers ?? []).filter((p) => p.optedOut).length);

  // ─── Through the TPG bot ───
  // This page decides what's said, and the bot decides how it goes out. Starting, ending and
  // posting results happen from the round bar, with the messages here. This page sends
  // reminders and other posts, and fixes a post that went out. Mentions use real account ids
  // where the bot has told us them, so its post pings for real, while the preview stays readable.
  const linked = () => flagEnabled('botHook') && !!botLink();
  const botRoundId = () => (linked() ? selectedRound()?.botRoundId : undefined);
  const botRound = () => botSeasonRounds().find((round) => round.id === botRoundId());
  const role = createMemo(() => (activeAnnouncement() ? announcementRole(activeAnnouncement()!) : null));
  const botText = createMemo(() => {
    const announcement = activeAnnouncement();
    if (!linked() || !announcement) return '';
    return renderRoundAnnouncement(selectedRound(), announcement, { ping: true });
  });
  const toRemind = createMemo(() =>
    role() === 'reminder' ? reminderPeople(activeAnnouncement()!.template, missingPlayers(), players()) : { userIds: [], unreachable: [] },
  );
  const people = (count: number) => (count === 1 ? '1 person' : `${count} people`);

  /** What this message is to the round bar, said once so the host knows where it goes. */
  const roleNote = createMemo(() => {
    if (!linked()) return null;
    switch (role()) {
      case 'start':
        return 'I post this in the thread when you start a round from the bar at the top.';
      case 'end':
        return 'I post this in the thread when you end a round from the bar at the top.';
      case 'results':
        return "I post this in the thread when you post a round's results from the bar at the top, once it's locked.";
      case 'reminder':
        return botRound()?.status === 'open' ? null : 'Reminders go out while the round is open on Discord.';
      default:
        return null;
    }
  });

  const [ask, setAsk] = createSignal<ConfirmRequest | null>(null);

  const botActions = createMemo<BotAction[]>(() => {
    if (!linked() || activeIsSample()) return [];
    const text = botText();
    if (!text.trim()) return [];
    const reach = toRemind();
    const kind = role();
    const postName = kind === 'start' || kind === 'end' || kind === 'results' ? POST_NAME[kind] : null;
    const roundId = botRoundId();
    const roundWords = botRound()?.title ?? 'this round';
    const actions: Record<BotOffer, BotAction> = {
      post: {
        id: 'post',
        label: 'Post this in the thread',
        hint: 'A server admin has to allow these: at most 3 a round, 10 minutes apart.',
        ask: () => ({
          title: 'Post this in the thread?',
          body: () => <PostPreview label="This goes in the thread:" text={text} />,
          confirmLabel: 'Post it',
          run: () => botAnnounce(text),
        }),
      },
      remind: {
        id: 'remind',
        label: 'Send as a reminder',
        hint: `It pings ${people(reach.userIds.length)} from this list, at most 3 reminders a round, 6 hours apart.`,
        disabled: reach.userIds.length === 0,
        ask: () => ({
          title: 'Send this reminder?',
          body: () => (
            <>
              <PostPreview label="This goes in the thread:" text={text} />
              <Fact>It pings {people(reach.userIds.length)}. Anyone who's turned pings off with the bot is left out.</Fact>
              <Show when={reach.unreachable.length > 0}>
                <Fact>It can't ping {reach.unreachable.join(', ')} until they've posted with the bot once.</Fact>
              </Show>
            </>
          ),
          confirmLabel: 'Send it',
          run: () => botRemind(text, reach.userIds),
        }),
      },
      edit: {
        id: 'edit',
        label: 'Edit the post on Discord',
        hint: `Changes the bot's ${postName ?? ''} post for ${roundWords} in the thread to say this. It allows a few edits.`,
        ask: () => ({
          title: `Edit the ${postName ?? ''} post on Discord?`,
          body: () => (
            <>
              <PostPreview label={`The bot's ${postName ?? ''} post for ${roundWords} changes to say this:`} text={text} />
              <Fact>It allows a few edits, so check it reads right first.</Fact>
            </>
          ),
          confirmLabel: 'Edit the post',
          // Always this round's post: the bot's latest one may be another round's.
          run: () => (kind === 'start' || kind === 'end' || kind === 'results' ? botEditPost(kind, text, roundId) : undefined),
        }),
      },
    };
    return botOffers(botRound()?.status, activeAnnouncement(), !!selectedRound()?.botResultsPosted).map((offer) => actions[offer]);
  });

  async function copyPart(text: string, index: number) {
    if (await copyToClipboard(text)) flashCopied(`msg-${index}`);
  }

  return (
    <div class="h-full overflow-y-auto">
      <div class="max-w-2xl mx-auto px-4 py-6 space-y-4">
        {/* Header */}
        <div class="flex items-start justify-between gap-3">
          <div class="min-w-0">
            <h1 class="text-lg font-semibold text-text-primary">Communications</h1>
            <p class="text-sm text-text-muted mt-0.5">
              {linked()
                ? 'What goes in your thread: round announcements, reminders, shoutouts. The TPG bot posts them for you.'
                : 'Messages ready to paste into Discord — round announcements, reminders, shoutouts.'}
            </p>
          </div>
          <span class="flex-shrink-0 text-[11px] text-text-muted pt-2">
            {activeIsSample() ? 'sample preview' : `${announcementParts().length} message${announcementParts().length === 1 ? '' : 's'} ready`}
          </span>
        </div>

        {/* The shared round bar — same timeline, state and next step as the Round page */}
        <NextStepBar />
        <Show when={!isCurrentSelected()}>
          <p class="text-[11px] text-text-muted -mt-1">Rendering with round {selectedRound()?.index}'s targets and times.</p>
        </Show>

        {/* Announcement tabs — every context can keep several messages ready */}
        <div class="flex items-center gap-1.5 flex-wrap">
          <For each={announcements()}>
            {(a) => (
              <button
                class={`px-2.5 py-1 rounded-lg border text-xs font-medium transition-colors ${
                  activeAnnouncement()?.id === a.id
                    ? 'border-accent-blue/60 bg-accent-blue/15 text-text-primary'
                    : 'border-white/10 text-text-secondary hover:text-text-primary hover:bg-white/5'
                }`}
                onClick={() => setActiveAnnId(a.id)}
              >
                {a.name || 'Untitled'}
              </button>
            )}
          </For>
          <div class="relative">
            <button
              class="flex items-center gap-1 px-2 py-1 rounded-lg border border-dashed border-white/15
                     text-[11px] text-text-muted hover:text-text-primary hover:bg-white/5 transition-colors"
              title="Add a message from a template, or a blank one"
              onClick={() => setAddMenuOpen((o) => !o)}
            >
              <svg class="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 4v16m8-8H4" />
              </svg>
              New
            </button>
            <Show when={addMenuOpen()}>
              {/* click-away backdrop */}
              <div class="fixed inset-0 z-10" onClick={() => setAddMenuOpen(false)} />
              <div
                class="absolute left-0 top-full mt-1 z-20 w-56 py-1 rounded-lg border border-white/10
                          bg-bg-secondary shadow-xl"
              >
                <For each={TEMPLATES}>
                  {(t) => (
                    <button class="w-full text-left px-3 py-1.5 hover:bg-white/5 transition-colors" onClick={() => addFromTemplate(t)}>
                      <div class="text-xs text-text-primary">{t.label}</div>
                      <div class="text-[10px] text-text-muted">{t.hint}</div>
                    </button>
                  )}
                </For>
              </div>
            </Show>
          </div>
          <div class="flex-1" />
          <Show when={announcements().length > 1}>
            <button
              class="text-[11px] text-text-muted hover:text-accent-red transition-colors"
              title="Delete this announcement"
              onClick={() => {
                const a = activeAnnouncement();
                if (a && window.confirm(`Delete "${a.name || 'Untitled'}"?`)) {
                  removeAnnouncement(a.id);
                  setActiveAnnId(null);
                }
              }}
            >
              Delete
            </button>
          </Show>
          <button
            class="flex items-center gap-1 text-[11px] text-accent-blue hover:text-accent-blue/80 transition-colors"
            onClick={() => setAnnEditorOpen(true)}
          >
            <svg class="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path
                stroke-linecap="round"
                stroke-linejoin="round"
                stroke-width="2"
                d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z"
              />
            </svg>
            Edit template
          </button>
        </div>

        {/* Round end — the selected round's own end time, feeding {end} (and the bot's
            closing). Same field as the Round page's timing card, so the two can't drift. */}
        <Show when={selectedRound()}>
          {(round) => (
            <div class="flex items-center gap-x-2 gap-y-1 flex-wrap text-xs">
              <label for="comms-round-end" class="font-medium text-text-secondary">
                Round {round().index} ends
              </label>
              <Show
                when={round().status !== 'locked'}
                fallback={
                  <span class={extras().roundEnd ? 'text-text-primary' : 'text-text-muted'}>
                    {extras().roundEnd ? whenWords(extras().roundEnd!) : 'not set'}
                  </span>
                }
              >
                <input
                  id="comms-round-end"
                  type="datetime-local"
                  class="px-2 py-1 bg-bg-tertiary border border-white/10 rounded-lg text-xs
                         text-text-primary focus:outline-none focus:border-accent-blue/50"
                  value={extras().roundEnd ?? ''}
                  onInput={(e) => setRoundTimes(round().id, { endTime: e.currentTarget.value })}
                />
              </Show>
              <Show when={anyUsesEnd() && !extras().roundEnd}>
                <span class="text-[11px] text-accent-orange">{'{end}'} stays blank until it's set</span>
              </Show>
            </div>
          )}
        </Show>

        {/* Reminder grounding: what {missing} resolves to right now */}
        <Show when={usesMissing()}>
          <p class="text-[11px] text-text-muted">
            {(() => {
              const total = extras().missingPlayers?.length ?? 0;
              const listed = total - mutedMissing();
              if (roster().length === 0) return "{missing} fills with everyone who hasn't submitted — add your players in Setup first.";
              if (total === 0) return 'Everyone on the roster has submitted — {missing} renders empty.';
              const waiting = `Waiting on ${total} of ${roster().length} players`;
              if (mutedMissing() === 0) return `${waiting} — {missing} lists them.`;
              return `${waiting} — {missing} lists ${listed || 'none'} (${mutedMissing()} opted out of pings); {missingCount} counts all ${total}.`;
            })()}
          </p>
        </Show>

        <Show when={!activeIsSample() && announcementParts().length > 1}>
          <div class="text-[11px] text-accent-orange">
            Too long for one Discord message — split into {announcementParts().length}.{linked() ? '' : ' Send them in order.'}
          </div>
        </Show>

        {/* What Discord will show — or the raw text that gets copied */}
        <div class="flex justify-end">
          <PreviewToggle raw={annRawView()} onChange={setAnnRawView} />
        </div>
        <Show when={!annRawView()} fallback={<RawPreview parts={announcementParts()} />}>
          <DiscordPreview parts={announcementParts()} />
        </Show>

        <Show
          when={!activeIsSample()}
          fallback={
            <p class="text-[11px] text-text-muted">
              This message uses the round's target — generate it on the Round page (or enter it by hand) and this becomes the real message
              {linked() ? '' : ', ready to copy'}.
            </p>
          }
        >
          {/* With the TPG bot, the bot sends: nothing to copy and paste. */}
          <Show when={!linked()}>
            <For each={announcementParts()}>
              {(part, i) => (
                <Button fullWidth variant="secondary" onClick={() => void copyPart(part, i())}>
                  <Show
                    when={copied() === `msg-${i()}`}
                    fallback={<span>{announcementParts().length > 1 ? `Copy ${i() + 1}/${announcementParts().length}` : 'Copy for Discord'}</span>}
                  >
                    <span class="text-accent-green">Copied!</span>
                  </Show>
                </Button>
              )}
            </For>
          </Show>
        </Show>

        <Show when={roleNote()}>
          {(note) => (
            <p class="flex items-start gap-1.5 text-[11px] text-text-muted">
              <svg class="w-3.5 h-3.5 mt-px flex-shrink-0 text-accent-blue/70" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
              </svg>
              <span>{note()}</span>
            </p>
          )}
        </Show>

        <For each={botActions()}>
          {(action) => (
            <div class="space-y-1">
              <Button fullWidth variant="secondary" disabled={action.disabled} onClick={() => setAsk(action.ask())}>
                {action.label}
              </Button>
              <p class="text-[11px] text-text-muted">{action.hint}</p>
            </div>
          )}
        </For>
        <ConfirmDialog request={ask()} onClose={() => setAsk(null)} />

        <AnnouncementModal open={annEditorOpen()} onClose={() => setAnnEditorOpen(false)} announcementId={activeAnnouncement()?.id ?? null} />
      </div>
    </div>
  );
}
