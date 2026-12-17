import { type Accessor, createEffect, createMemo, createSignal, For, onSettled, Show } from 'solid-js';
import { Card } from '@tpg-kit/ui';
import { Button } from '@tpg-kit/ui';
import { ReviewModal } from './ReviewModal';
import { CsvImportModal } from './CsvImportModal';
import { SubmissionRoster } from './SubmissionRoster';
import { LiveBoardUpdateButton } from './LiveBoardUpdateButton';
import { BotRoundSource } from './BotRoundSource';
import { reviewAsked, takeReviewAsk } from './review-request';
import { flagEnabled } from '@tpg-kit/shell/flags';
import { botSettleEdit } from '../stores/host-bot';
import {
  working,
  viewedRound,
  threadMessages,
  setThreadMessages,
  removeThreadMessage,
  applyReviewRecords,
  rosterIds,
  activeRosterIds,
  teams,
  discordTags,
  botLink,
  playerName,
  playerPingOptedIn,
  resolveSubmissionIdentities,
  submissionNameKind,
  setSubmissionNameKind,
} from '../stores/host';
import { missingMentions } from '@tpg-kit/format';
import { parseThread } from '@tpg-kit/import';
import { parseDelimitedSubmissions as parseDelimited, type DelimitedTable } from '@tpg-kit/import';
import { isSubmission, messageHasImage } from '@tpg-kit/scoring';
import { copyToClipboard, parseThreadHtml } from '@tpg-kit/browser';
import type { ParsedThreadMessage } from '@tpg-kit/import';
import type { GenRegion } from '@tpg-kit/targets';
import { FlagName } from '@tpg-kit/ui';
import { ScoreAsIcon } from '@tpg-kit/ui';

/** `areaGeoJson` and `regions` are Review's: the dataset as the map shows it, and its shapes by name. */
export function SubmissionsMode(props: { areaGeoJson?: Accessor<GeoJSON.FeatureCollection | null>; regions?: Accessor<GenRegion[]> }) {
  const [pasteError, setPasteError] = createSignal<string | null>(null);
  const [reviewOpen, setReviewOpen] = createSignal(false);
  const [csvTable, setCsvTable] = createSignal<DelimitedTable | null>(null);
  const [csvModalOpen, setCsvModalOpen] = createSignal(false);

  // ─── Data paste (Discord thread or structured spreadsheet) ───

  /**
   * Merge freshly parsed messages into whatever's already imported. A thread can
   * be copied in several passes (one part, then the next), so each paste appends
   * rather than replaces. Messages are deduped by fingerprint — re-pasting an
   * overlapping chunk won't double-count, and existing rows keep their review
   * state and any roster edits the host already made.
   */
  /** Clipboard text we've already imported or dismissed — so the focus
   *  detector never re-suggests the same paste. */
  let lastHandledText = '';

  function appendMessages(messages: ParsedThreadMessage[]): ParsedThreadMessage[] {
    const prepared = resolveSubmissionIdentities(applyReviewRecords(messages));
    let additions: ParsedThreadMessage[] = [];
    setThreadMessages((prev) => {
      const seen = new Set(prev.map((m) => m.fingerprint));
      additions = prepared.filter((m) => !seen.has(m.fingerprint));
      return additions.length ? [...prev, ...additions] : prev;
    });
    return additions;
  }

  // ─── Post-import confirmation (so a paste never feels like a no-op) ───

  const [importNote, setImportNote] = createSignal<{ text: string; ok: boolean } | null>(null);
  let importNoteTimer: ReturnType<typeof setTimeout> | undefined;

  /** Say plainly what landed — the new submissions and who they span. */
  function reportImport(parsedCount: number, additions: ParsedThreadMessage[]) {
    const subs = additions.filter(isSubmission);
    const names = subs.map((m) => m.username?.trim()).filter(Boolean) as string[];
    let text: string;
    let ok = true;
    if (additions.length === 0) {
      ok = false;
      text =
        parsedCount > 0 ? `Already imported — nothing new in those ${parsedCount} message${parsedCount > 1 ? 's' : ''}.` : 'Nothing to import from that paste.';
    } else if (subs.length === 0) {
      text = `Added ${additions.length} message${additions.length > 1 ? 's' : ''} — no new submissions yet.`;
    } else {
      const range =
        names.length >= 2 && names[0] !== names[names.length - 1] ? ` — ${names[0]} → ${names[names.length - 1]}` : names.length >= 1 ? ` — ${names[0]}` : '';
      text = `Imported ${subs.length} submission${subs.length > 1 ? 's' : ''}${range}.`;
    }
    setImportNote({ text, ok });
    clearTimeout(importNoteTimer);
    importNoteTimer = setTimeout(() => setImportNote(null), 6000);
  }

  function ingest(text: string, html: string) {
    setPasteError(null);
    lastHandledText = text; // this clipboard content is now accounted for
    setSuggestion(null);
    const messages = parseThread({ text, html }, { parseHtml: parseThreadHtml });
    if (messages.length > 0) {
      reportImport(messages.length, appendMessages(messages));
      return;
    }
    // Not a Discord thread — try structured spreadsheet/CSV/TSV rows. Mapping is
    // confirmed in a modal before anything is imported.
    const table = parseDelimited(text);
    if (table) {
      setCsvTable(table);
      setCsvModalOpen(true);
      return;
    }
    setPasteError(
      "Couldn't read that as a Discord thread or a table — paste a Discord thread (with usernames and timestamps), or rows with a player and a coordinate.",
    );
  }

  /** Re-resolve submission identities over the current thread (after an edit). */
  function rematchRoster() {
    setThreadMessages((prev) => resolveSubmissionIdentities(prev));
  }

  /** Structured spreadsheet/CSV import — same downstream flow as a Discord paste. */
  function ingestCsv(messages: ParsedThreadMessage[]) {
    reportImport(messages.length, appendMessages(messages));
  }

  function handlePaste(e: ClipboardEvent) {
    e.preventDefault();
    const html = e.clipboardData?.getData('text/html') ?? '';
    const text = e.clipboardData?.getData('text/plain') ?? '';
    ingest(text, html);
  }

  /** Clipboard API path for the button — picks up text/html when permitted. */
  async function handlePasteButton() {
    setPasteError(null);
    try {
      let html = '';
      let text = '';
      if (navigator.clipboard.read) {
        const items = await navigator.clipboard.read();
        for (const item of items) {
          if (item.types.includes('text/html')) {
            html = await (await item.getType('text/html')).text();
          }
          if (item.types.includes('text/plain')) {
            text = await (await item.getType('text/plain')).text();
          }
        }
      } else {
        text = await navigator.clipboard.readText();
      }
      ingest(text, html);
    } catch {
      setPasteError('Clipboard access was blocked — click the box below and press Ctrl+V instead.');
    }
  }

  // ─── Clipboard suggestion on focus (best-effort, never prompts) ───
  //
  // When you tab back to this page we peek at the clipboard and, if it looks
  // like submissions, offer a one-click import. Browsers only allow a silent
  // read once clipboard-read is granted (which the "Paste" button does on first
  // use in Chromium); everywhere else this stays quiet and the paste box works.

  const [suggestion, setSuggestion] = createSignal<{ text: string; label: string } | null>(null);

  /** A cheap "does this look like submissions?" check, reusing the real parsers. */
  function detectSubmissions(text: string): string | null {
    if (!text || text.trim().length < 8) return null;
    const msgs = parseThread({ text, html: '' });
    const subs = msgs.filter(isSubmission).length;
    if (subs > 0) return `Looks like ${subs} submission${subs > 1 ? 's' : ''} on your clipboard`;
    if (msgs.some((m) => m.entries.length > 0)) return 'Looks like a Discord thread on your clipboard';
    const table = parseDelimited(text);
    if (table && table.rows.length > 0) return `Looks like ${table.rows.length} row${table.rows.length > 1 ? 's' : ''} on your clipboard`;
    return null;
  }

  async function peekClipboard() {
    try {
      if (!navigator.clipboard?.readText) return;
      // Never prompt on focus — only read when permission is already granted.
      const perm = await navigator.permissions?.query({ name: 'clipboard-read' } as unknown as PermissionDescriptor);
      if (perm?.state !== 'granted') return;
      const text = await navigator.clipboard.readText();
      if (!text || text === lastHandledText) return;
      const label = detectSubmissions(text);
      setSuggestion(label ? { text, label } : null);
    } catch {
      // Blocked / unsupported — stay silent.
    }
  }

  async function importSuggested() {
    setSuggestion(null);
    await handlePasteButton();
  }

  function dismissSuggestion() {
    const s = suggestion();
    if (s) lastHandledText = s.text; // don't nag again for this exact clipboard
    setSuggestion(null);
  }

  onSettled(() => {
    void peekClipboard();
    window.addEventListener('focus', peekClipboard);
    return () => {
      window.removeEventListener('focus', peekClipboard);
      clearTimeout(importNoteTimer);
    };
  });

  const stats = createMemo(() => {
    const messages = threadMessages();
    const submissions = messages.filter(isSubmission).length;
    const realImages = messages.some((m) => m.imageUrls.length > 0);
    return { total: messages.length, submissions, realImages };
  });

  /** Messages worth reviewing: anything with an image or coordinates. */
  const reviewable = createMemo(() => threadMessages().filter((m) => messageHasImage(m) || m.entries.length > 0));
  const unreviewedCount = createMemo(() => reviewable().filter((m) => !m.reviewed).length);

  // ─── Player roster ───

  const [copiedMissing, setCopiedMissing] = createSignal(false);

  /** Player ids with a counted submission (incl. tagged midpoint partners). */
  const submittedIds = createMemo(() => {
    const ids = new Set<string>();
    for (const message of threadMessages()) {
      if (message.excluded || !isSubmission(message)) continue;
      for (const entry of message.entries) if (entry.playerId) ids.add(entry.playerId);
    }
    return ids;
  });

  const rosterStatus = createMemo(() => {
    const submitted = submittedIds();
    const ids = activeRosterIds();
    const done = ids.filter((id) => submitted.has(id)).map(playerName);
    const missingIds = ids.filter((id) => !submitted.has(id));
    const missing = missingIds.map(playerName);
    // Who the copy button may @mention. They all still show as missing above.
    const toMention = missingIds.map((id) => ({ name: playerName(id), ...(playerPingOptedIn(id) ? {} : { optedOut: true }) }));
    // Submitters who aren't on any team — drop-ins the host may want to add.
    // (Eliminated players are on the FULL roster, so a late submission from one
    // isn't flagged as a stranger here.)
    const known = new Set(rosterIds());
    const seen = new Set<string>();
    const extras: string[] = [];
    for (const message of threadMessages()) {
      if (message.excluded || !isSubmission(message)) continue;
      for (const entry of message.entries) {
        if (entry.playerId && !known.has(entry.playerId) && !seen.has(entry.playerId)) {
          seen.add(entry.playerId);
          extras.push(entry.player || playerName(entry.playerId));
        }
      }
    }
    return { done, missing, extras, toMention };
  });

  async function copyMissing() {
    const text = missingMentions(rosterStatus().toMention, discordTags());
    if (text && (await copyToClipboard(text))) {
      setCopiedMissing(true);
      setTimeout(() => setCopiedMissing(false), 1500);
    }
  }

  /** Why a message doesn't count as a submission (empty when it does). */
  function gateReasons(message: ParsedThreadMessage): string[] {
    const reasons: string[] = [];
    if (message.entries.length === 0) reasons.push('no coordinates');
    // Structured CSV rows have no screenshot by design — don't flag them.
    if (!messageHasImage(message) && message.source !== 'csv' && message.source !== 'bot') reasons.push('no image');
    return reasons;
  }

  // ─── Submission review (slim list ↔ detail modal) ───

  const [reviewFocusId, setReviewFocusId] = createSignal<string | null>(null);
  const [subFilter, setSubFilter] = createSignal<'all' | 'review' | 'issues'>('all');

  function openReview(id?: string) {
    setReviewFocusId(id ?? null);
    setReviewOpen(true);
  }

  // "Review" in the round bar, from this page or another: open it once it's on screen.
  createEffect(
    () => reviewAsked(),
    (asked) => {
      if (asked && takeReviewAsk()) openReview();
    },
  );

  /** This competition takes its posts from the TPG bot, so there's nothing to paste or copy. */
  const onBot = () => flagEnabled('botHook') && !!botLink();

  /** Open the review modal on the message where this player submitted. */
  function openPlayer(playerId: string) {
    const msg = threadMessages().find((m) => !m.excluded && m.entries.some((e) => e.playerId === playerId));
    if (msg) openReview(msg.id);
  }

  const inQueue = (m: ParsedThreadMessage) => messageHasImage(m) || m.entries.length > 0;

  /** Player id → team label (for tying submissions to teams). */
  const teamByPlayer = createMemo(() => {
    const map = new Map<string, string>();
    for (const t of teams()) {
      const label = t.name?.trim() || t.memberIds.map(playerName).join(' + ');
      for (const id of t.memberIds) map.set(id, label);
    }
    return map;
  });

  /** Which teams a message's entries belong to, and any players on no team. */
  function messageTeams(message: ParsedThreadMessage): { teams: string[]; unmatched: string[] } {
    const set = new Set<string>();
    const unmatched: string[] = [];
    const seen = new Set<string>();
    for (const e of message.entries) {
      const team = e.playerId ? teamByPlayer().get(e.playerId) : undefined;
      if (team) set.add(team);
      else if (teams().length > 0 && e.playerId && !seen.has(e.playerId)) {
        seen.add(e.playerId);
        unmatched.push(e.player || playerName(e.playerId));
      }
    }
    return { teams: [...set], unmatched };
  }

  type SubStatus = 'excluded' | 'approved' | 'issue' | 'new';
  function subStatus(message: ParsedThreadMessage): SubStatus {
    if (message.excluded) return 'excluded';
    if (gateReasons(message).length > 0) return 'issue';
    if (message.reviewed) return 'approved';
    return 'new';
  }

  const STATUS_DOT: Record<SubStatus, string> = {
    new: 'bg-accent-blue',
    approved: 'bg-accent-green',
    issue: 'bg-accent-orange',
    excluded: 'bg-accent-red',
  };

  function subBrief(message: ParsedThreadMessage): string {
    const reasons = gateReasons(message);
    if (reasons.length > 0) return reasons.join(' · ');
    const n = message.entries.length;
    const who = [...new Set(message.entries.map((e) => e.player))].join(', ');
    return `${n} coord${n === 1 ? '' : 's'}${who ? ` · ${who}` : ''}`;
  }

  const filteredMessages = createMemo(() => {
    const f = subFilter();
    return threadMessages().filter((m) => {
      if (!inQueue(m)) return false; // neither coords nor image → chat, not a submission
      if (f === 'review') return !m.reviewed && !m.excluded;
      if (f === 'issues') return gateReasons(m).length > 0 || messageTeams(m).unmatched.length > 0;
      return true;
    });
  });

  /** Messages that look like submissions (have an image and/or coordinates). */
  const queueCount = createMemo(() => threadMessages().filter(inQueue).length);

  const reviewOverview = createMemo(() => {
    let approved = 0,
      needs = 0,
      issues = 0,
      unmatched = 0;
    for (const m of threadMessages()) {
      if (!inQueue(m)) continue; // ignore plain chat messages
      const s = subStatus(m);
      if (s === 'approved') approved++;
      else if (s === 'issue') issues++;
      else if (s === 'new') needs++;
      unmatched += messageTeams(m).unmatched.length;
    }
    return { approved, needs, issues, unmatched };
  });

  return (
    <>
      <Show when={onBot()}>
        <BotRoundSource />
      </Show>

      {/* ─── Data paste (Discord thread or spreadsheet) ─── */}
      {/* A round taking its posts from the bot has nothing to paste, and a paste would count them twice. */}
      <Show when={!onBot()}>
        <Card
          title="Data (Discord, spreadsheet)"
          collapsible
          storageKey="host_sub_thread"
          headerRight={
            <div
              class="flex items-center rounded-md border border-white/10 overflow-hidden text-[10px] font-medium"
              title="How pasted names are matched. Nicknames are fuzzy-matched (Discord display names); handles match exactly (a bot / stable Discord handles)."
            >
              <For each={['nickname', 'username'] as const}>
                {(kind) => (
                  <button
                    class={`px-2 py-0.5 transition-colors ${
                      submissionNameKind() === kind ? 'bg-accent-blue/25 text-accent-blue' : 'text-text-muted hover:text-text-secondary'
                    }`}
                    onClick={(e) => {
                      e.stopPropagation();
                      setSubmissionNameKind(kind);
                      rematchRoster();
                    }}
                  >
                    {kind === 'nickname' ? 'Nicknames' : 'Handles'}
                  </button>
                )}
              </For>
            </div>
          }
        >
          <div class="space-y-2">
            {/* Clipboard hint — offers a one-click import when it spots submissions */}
            <Show when={suggestion()}>
              {(s) => (
                <div class="flex items-center gap-2 px-3 py-2 rounded-lg bg-accent-blue/10 border border-accent-blue/25">
                  <svg class="w-4 h-4 flex-shrink-0 text-accent-blue" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path
                      stroke-linecap="round"
                      stroke-linejoin="round"
                      stroke-width="2"
                      d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2"
                    />
                  </svg>
                  <span class="flex-1 min-w-0 text-[11px] text-text-secondary truncate">{s().label}</span>
                  <button class="flex-shrink-0 text-[11px] font-medium text-accent-blue hover:text-accent-blue/80" onClick={() => void importSuggested()}>
                    Import
                  </button>
                  <button class="flex-shrink-0 text-[11px] text-text-muted hover:text-text-primary" onClick={dismissSuggestion}>
                    Dismiss
                  </button>
                </div>
              )}
            </Show>
            <div
              tabindex="0"
              class="px-3 py-4 border-2 border-dashed border-white/15 rounded-lg text-center text-xs text-text-muted cursor-text focus:border-accent-blue/50 focus:outline-none hover:border-white/25 transition-colors"
              onPaste={handlePaste}
            >
              Click here and press <span class="font-mono text-text-secondary">Ctrl+V</span> to paste a Discord thread or spreadsheet rows
              <div class="mt-1 text-[11px]">
                Paste in parts if you like — each paste adds to the list. Discord: copy <em>in the browser</em> to bring the images. Spreadsheet/CSV: I’ll ask
                you to confirm the columns.
              </div>
            </div>
            <div class="flex gap-2">
              <Button size="sm" variant="secondary" class="flex-1" onClick={() => void handlePasteButton()}>
                Paste from clipboard
              </Button>
              <Show when={threadMessages().length > 0}>
                <Button size="sm" variant="ghost" onClick={() => setThreadMessages([])}>
                  Clear
                </Button>
              </Show>
            </div>
            <Show when={pasteError()}>
              <div class="text-xs text-accent-red">{pasteError()}</div>
            </Show>
            {/* What the last paste actually added — so it never feels like a no-op */}
            <Show when={importNote()}>
              {(note) => (
                <div class={`flex items-center gap-1.5 text-[11px] ${note().ok ? 'text-accent-green' : 'text-text-muted'}`}>
                  <svg class="w-3.5 h-3.5 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <Show
                      when={note().ok}
                      fallback={
                        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                      }
                    >
                      <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 13l4 4L19 7" />
                    </Show>
                  </svg>
                  <span>{note().text}</span>
                </div>
              )}
            </Show>
            <Show when={threadMessages().length > 0}>
              <div class="text-xs text-text-secondary">
                {stats().total} messages · {stats().submissions} valid submissions
                <Show when={!stats().realImages}>
                  <span class="text-text-muted"> (text paste — image previews unavailable)</span>
                </Show>
              </div>
            </Show>
          </div>
        </Card>
      </Show>

      {/* ─── Submission status (read-only — the roster is managed in Setup) ─── */}
      <Card
        title="Submission status"
        collapsible
        storageKey="host_sub_roster"
        headerRight={
          <Show when={teams().length > 0}>
            <span
              class={`px-2 py-0.5 text-xs font-medium rounded ${
                rosterStatus().missing.length === 0 ? 'bg-accent-green/20 text-accent-green' : 'bg-accent-orange/20 text-accent-orange'
              }`}
            >
              {rosterStatus().done.length}/{activeRosterIds().length}
            </span>
          </Show>
        }
      >
        {/* On the bot, who's missing gets a reminder (Communications) rather than a paste of @mentions. */}
        <SubmissionRoster
          status={rosterStatus}
          submitted={submittedIds}
          copiedMissing={copiedMissing}
          onCopyMissing={onBot() ? undefined : () => void copyMissing()}
          onOpenPlayer={openPlayer}
        />
      </Card>

      {/* ─── Parsed submissions (grounding) ─── */}
      <Show when={threadMessages().length > 0}>
        <Card
          title={`Submissions (${queueCount()})`}
          collapsible
          storageKey="host_sub_list"
          headerRight={
            <Show when={reviewable().length > 0}>
              <button
                class="px-2.5 py-1 rounded-md text-xs font-medium bg-accent-blue text-white hover:bg-accent-blue/90 transition-colors"
                onClick={(e) => {
                  e.stopPropagation();
                  openReview();
                }}
              >
                Review<Show when={unreviewedCount() > 0}> · {unreviewedCount()} new</Show>
              </button>
            </Show>
          }
        >
          <div class="space-y-2">
            {/* Overview chips */}
            <div class="flex flex-wrap items-center gap-1.5 text-[11px]">
              <span class="text-text-muted">{reviewOverview().approved} reviewed</span>
              <Show when={reviewOverview().needs > 0}>
                <span class="px-1.5 py-0.5 rounded bg-accent-blue/15 text-accent-blue">{reviewOverview().needs} to review</span>
              </Show>
              <Show when={reviewOverview().issues > 0}>
                <span class="px-1.5 py-0.5 rounded bg-accent-orange/15 text-accent-orange">{reviewOverview().issues} issues</span>
              </Show>
              <Show when={reviewOverview().unmatched > 0}>
                <span class="px-1.5 py-0.5 rounded bg-accent-orange/15 text-accent-orange" title="Submitted under a name not on any team">
                  {reviewOverview().unmatched} unmatched
                </span>
              </Show>
            </div>

            {/* Filter */}
            <div class="flex gap-0.5 p-0.5 bg-bg-tertiary/50 rounded-lg w-fit">
              <For
                each={
                  [
                    { id: 'all', label: 'All' },
                    { id: 'review', label: 'To review' },
                    { id: 'issues', label: 'Issues' },
                  ] as const
                }
              >
                {(f) => (
                  <button
                    class={`px-2 py-0.5 rounded-md text-[11px] font-medium transition-colors ${
                      subFilter() === f.id ? 'bg-accent-blue text-white' : 'text-text-secondary hover:text-text-primary'
                    }`}
                    onClick={() => setSubFilter(f.id)}
                  >
                    {f.label}
                  </button>
                )}
              </For>
            </div>

            {/* Slim, clickable list — detail opens in the review modal */}
            <div class="space-y-0.5 max-h-96 overflow-y-auto -mx-1 px-1">
              <For each={filteredMessages()} fallback={<div class="text-xs text-text-muted px-1 py-2">Nothing here.</div>}>
                {(message) => {
                  const mt = () => messageTeams(message);
                  return (
                    <>
                      <div class="group relative flex items-center">
                        <button
                          class="w-full flex items-center gap-2 px-2 py-1.5 pr-8 rounded-lg hover:bg-white/5 text-left transition-colors"
                          onClick={() => openReview(message.id)}
                          title="Open in review"
                        >
                          <span class={`w-2 h-2 rounded-full flex-shrink-0 ${STATUS_DOT[subStatus(message)]}`} />
                          <div class="min-w-0 flex-1">
                            <div class="flex items-center gap-1.5">
                              <span class={`text-xs font-medium truncate ${message.excluded ? 'text-text-muted line-through' : 'text-text-primary'}`}>
                                <FlagName text={message.username} />
                              </span>
                              <For each={mt().teams}>
                                {(tn) => (
                                  <span class="px-1 py-0.5 text-[9px] rounded bg-accent-blue/15 text-accent-blue truncate max-w-[7rem]">
                                    <FlagName text={tn} />
                                  </span>
                                )}
                              </For>
                              <Show when={mt().unmatched.length > 0}>
                                <span
                                  class="px-1 py-0.5 text-[9px] rounded bg-accent-orange/15 text-accent-orange"
                                  title={`Not on a team: ${mt().unmatched.join(', ')}`}
                                >
                                  no team
                                </span>
                              </Show>
                              <Show when={message.bot?.status === 'needs_edit'}>
                                <span
                                  class="px-1 py-0.5 text-[9px] rounded bg-accent-orange/15 text-accent-orange"
                                  title="You asked them to edit it. It won't count until that's settled."
                                >
                                  asked to edit
                                </span>
                              </Show>
                              <Show when={message.bot?.heldEdit}>
                                <span
                                  class="px-1 py-0.5 text-[9px] rounded bg-accent-orange/15 text-accent-orange"
                                  title="They edited it after the round closed. Accept or dismiss the edit just below."
                                >
                                  edited after closing
                                </span>
                              </Show>
                              <Show when={message.bot?.late}>
                                <span class="px-1 py-0.5 text-[9px] rounded bg-accent-orange/15 text-accent-orange" title="Posted after the round closed">
                                  late
                                </span>
                              </Show>
                              <Show when={message.immune}>
                                <span
                                  class="px-1 py-0.5 text-[9px] rounded bg-accent-purple/15 text-accent-purple flex items-center gap-0.5"
                                  title="Immune to elimination this round"
                                >
                                  <svg class="w-2.5 h-2.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                    <path
                                      stroke-linecap="round"
                                      stroke-linejoin="round"
                                      stroke-width="2"
                                      d="M9 12l2 2 4-4m5.618-4.016A11.955 11.955 0 0112 2.944a11.955 11.955 0 01-8.618 3.04A12.02 12.02 0 003 9c0 5.591 3.824 10.29 9 11.622 5.176-1.332 9-6.031 9-11.622 0-1.042-.133-2.052-.382-3.016z"
                                    />
                                  </svg>
                                  immune
                                </span>
                              </Show>
                              <Show when={message.entries.some((e) => e.scoreAs)}>
                                <span
                                  class="px-1 py-0.5 text-[9px] rounded bg-accent-cyan/15 text-accent-cyan flex items-center gap-0.5 flex-shrink-0"
                                  title={[
                                    'Scored from somewhere other than where it was submitted (a ruling in Review)',
                                    ...message.entries.map((e) => e.scoreAs?.note).filter(Boolean),
                                  ].join(' — ')}
                                >
                                  <ScoreAsIcon class="w-2.5 h-2.5" />
                                  scored as
                                </span>
                              </Show>
                            </div>
                            <div class="text-[10px] text-text-muted truncate">{subBrief(message)}</div>
                          </div>
                          <Show when={message.imageUrls.length > 0}>
                            <img src={message.imageUrls[0]} loading="lazy" class="w-8 h-8 rounded object-cover border border-white/10 flex-shrink-0" />
                          </Show>
                        </button>
                        {/* Remove — drops it and forgets the cache, so it can be re-pasted later. */}
                        {/* A bot post would only come back: its status is decided in Review. */}
                        <Show when={message.source !== 'bot'}>
                          <button
                            class="absolute right-1 top-1/2 -translate-y-1/2 p-1 rounded text-text-muted opacity-0 group-hover:opacity-100 hover:text-accent-red hover:bg-accent-red/10 transition-colors flex-shrink-0"
                            onClick={() => removeThreadMessage(message.id)}
                            title="Remove submission — you can paste it again later"
                            aria-label="Remove submission"
                          >
                            <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12" />
                            </svg>
                          </button>
                        </Show>
                      </div>
                      {/* An edit made after the round closed waits for the host: it counts only once accepted. */}
                      <Show when={message.bot?.heldEdit && onBot() && viewedRound()?.status !== 'locked'}>
                        <div class="flex items-center gap-2 flex-wrap pl-6 pr-2 pb-1 text-[11px]">
                          <span class="text-accent-orange">They changed this after the round closed.</span>
                          <button
                            type="button"
                            class="font-medium text-accent-blue hover:text-accent-blue/80"
                            title="Count the post as they edited it"
                            onClick={() => void botSettleEdit(message, 'accept')}
                          >
                            Accept the edit
                          </button>
                          <button
                            type="button"
                            class="text-text-muted hover:text-text-primary"
                            title="Keep the post as it was. Their edit stays on Discord, but doesn't count."
                            onClick={() => void botSettleEdit(message, 'dismiss')}
                          >
                            Dismiss it
                          </button>
                        </div>
                      </Show>
                    </>
                  );
                }}
              </For>
            </div>
          </div>
        </Card>
      </Show>

      {/* ─── Push to the live board — quiet, pinned to the bottom ─── */}
      <Show when={working.published && working.published.status !== 'final'}>
        <div class="sticky bottom-0 z-10 -mx-4 px-4 pt-2 pb-3 bg-bg-secondary/95 backdrop-blur border-t border-white/10">
          <LiveBoardUpdateButton compact />
        </div>
      </Show>

      <CsvImportModal open={csvModalOpen()} table={csvTable} onClose={() => setCsvModalOpen(false)} onImport={ingestCsv} />
      <ReviewModal open={reviewOpen()} onClose={() => setReviewOpen(false)} focusId={reviewFocusId} dataset={props.areaGeoJson} regions={props.regions} />
    </>
  );
}
