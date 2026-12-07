import { createMemo, createSignal, For, Show } from 'solid-js';
import { Card } from '@tpg-kit/ui';
import { Button } from '@tpg-kit/ui';
import {
  liveTeams as teams,
  player,
  playerName,
  updatePlayer,
  addRosterPlayer,
  removeRosterMember,
  groupIntoTeam,
  addTeamMember,
  renameTeam,
  disbandTeam,
  teamEliminated,
  eliminatedPool,
  lockRoster,
  setLockRoster,
  importPlayersFromSubmissions,
  rebuildIdentityFromSubmissions,
  clearRoster,
  liveRosterIds as rosterIds,
  pingDefaultOptIn,
  setPingDefaultOptIn,
  playerPingOptedIn,
  setPlayerPing,
  setAllPings,
} from '../stores/host';
import type { HostTeam } from '@tpg-kit/scoring';
import { FlagName } from '@tpg-kit/ui';

// ─── Avatar (initials + a stable color from the id) ──────────

const AVATAR_COLORS = [
  'bg-blue-500/25 text-blue-300',
  'bg-purple-500/25 text-purple-300',
  'bg-emerald-500/25 text-emerald-300',
  'bg-amber-500/25 text-amber-300',
  'bg-[#f43f5e]/25 text-[#fda4af]',
  'bg-cyan-500/25 text-cyan-300',
  'bg-indigo-500/25 text-indigo-300',
  'bg-teal-500/25 text-teal-300',
];

function colorFor(id: string): string {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return AVATAR_COLORS[h % AVATAR_COLORS.length];
}

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

function Avatar(props: { id: string; size?: 'sm' | 'md'; dim?: boolean }) {
  const name = () => playerName(props.id);
  const dims = () => (props.size === 'sm' ? 'w-6 h-6 text-[10px]' : 'w-8 h-8 text-xs');
  return (
    <div
      class={`${dims()} rounded-full flex items-center justify-center font-semibold flex-shrink-0 ${colorFor(props.id)} ${props.dim ? 'opacity-50 grayscale' : ''}`}
      title={name()}
    >
      {initials(name())}
    </div>
  );
}

// ─── Seamless inline field (looks like text, edits on focus) ──

function Field(props: { value: string; placeholder?: string; onCommit: (v: string) => void; mono?: boolean; class?: string; ariaLabel?: string }) {
  // Display-then-edit: shows the name as text (so flag emojis render as icons via
  // FlagName), and becomes a real input on focus/click — an <input> can't hold an
  // <img>, so a flag would otherwise show as bare letters on Windows.
  const [editing, setEditing] = createSignal(false);
  let ref: HTMLInputElement | undefined;
  const edit = () => {
    setEditing(true);
    queueMicrotask(() => ref?.focus());
  };
  return (
    <Show
      when={editing()}
      fallback={
        <button
          type="button"
          class={`text-left truncate bg-transparent rounded px-1 -mx-1 min-w-0 border border-transparent
                  hover:border-white/10 focus:outline-none focus:border-accent-blue/50 transition-colors
                  ${props.mono ? 'font-mono' : ''} ${props.class ?? ''}`}
          aria-label={props.ariaLabel}
          onFocus={edit}
          onClick={edit}
        >
          <Show when={props.value} fallback={<FlagName class="text-text-muted/60" text={props.placeholder} />}>
            <FlagName text={props.value} />
          </Show>
        </button>
      }
    >
      <input
        ref={ref}
        class={`bg-bg-tertiary rounded px-1 -mx-1 min-w-0 border border-accent-blue/50 focus:outline-none
                placeholder:text-text-muted/60 ${props.mono ? 'font-mono' : ''} ${props.class ?? ''}`}
        value={props.value}
        placeholder={props.placeholder}
        aria-label={props.ariaLabel}
        spellcheck="false"
        onBlur={(e) => {
          props.onCommit(e.currentTarget.value);
          setEditing(false);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur();
          else if (e.key === 'Escape') setEditing(false);
        }}
      />
    </Show>
  );
}

const DiscordGlyph = () => (
  <svg class="w-3 h-3 flex-shrink-0 text-[#5865F2]" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
    <path d="M20.3 4.4A19.8 19.8 0 0015.4 3l-.3.5a14.6 14.6 0 014.3 2.1 13.5 13.5 0 00-11-.1A14.1 14.1 0 018.9 3.5L8.6 3a19.7 19.7 0 00-4.9 1.5C.7 8.9-.1 13.2.3 17.5a20 20 0 006 3l.8-1.3c-.7-.3-1.4-.6-2-1l.5-.4a14 14 0 0012.8 0l.5.4c-.6.4-1.3.7-2 1l.8 1.3a19.9 19.9 0 006-3c.5-5-.8-9.3-3.2-13.1zM8.3 15c-1 0-1.8-1-1.8-2.1 0-1.2.8-2.1 1.8-2.1s1.8 1 1.8 2.1c0 1.2-.8 2.1-1.8 2.1zm7.4 0c-1 0-1.8-1-1.8-2.1 0-1.2.8-2.1 1.8-2.1s1.8 1 1.8 2.1c0 1.2-.8 2.1-1.8 2.1z" />
  </svg>
);

/**
 * One player's identity block: the mutable nickname on top, and the stable
 * Discord handle below (it doubles as the @mention target — a numeric id pings
 * for real).
 */
function PlayerFields(props: { id: string }) {
  const p = () => player(props.id);
  return (
    <div class="min-w-0 flex-1">
      <Field
        value={p()?.nickname ?? playerName(props.id)}
        placeholder="nickname"
        class="text-sm font-medium text-text-primary w-full"
        ariaLabel="Nickname"
        onCommit={(v) => updatePlayer(props.id, { nickname: v })}
      />
      <div
        class="flex items-center gap-1 mt-0.5 min-w-0"
        title="Discord handle — the player's stable identity, and what @mentions resolve to (a numeric ID pings for real)"
      >
        <DiscordGlyph />
        <Field
          value={p()?.username ?? ''}
          placeholder="discord handle"
          mono
          class="text-[11px] text-text-secondary w-full"
          ariaLabel="Discord handle"
          onCommit={(v) => updatePlayer(props.id, { username: v })}
        />
      </div>
    </div>
  );
}

// ─── Small icon buttons ──────────────────────────────────────

function IconButton(props: { title: string; onClick: () => void; children: any; danger?: boolean }) {
  return (
    <button
      class={`p-1 rounded transition-colors flex-shrink-0 ${props.danger ? 'text-text-muted hover:text-accent-red hover:bg-accent-red/10' : 'text-text-muted hover:text-text-primary hover:bg-white/5'}`}
      title={props.title}
      onClick={() => props.onClick()}
    >
      {props.children}
    </button>
  );
}

const XIcon = () => (
  <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
    <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12" />
  </svg>
);

const BellIcon = (props: { off?: boolean; class?: string }) => (
  <svg class={props.class ?? 'w-3.5 h-3.5'} fill="none" stroke="currentColor" viewBox="0 0 24 24">
    <path
      stroke-linecap="round"
      stroke-linejoin="round"
      stroke-width="2"
      d="M15 17h5l-1.405-1.405A2.032 2.032 0 0118 14.158V11a6.002 6.002 0 00-4-5.659V5a2 2 0 10-4 0v.341C7.67 6.165 6 8.388 6 11v3.159c0 .538-.214 1.055-.595 1.436L4 17h5m6 0v1a3 3 0 11-6 0v-1m6 0H9"
    />
    {props.off && <path stroke-linecap="round" stroke-width="2" d="M4 4l16 16" />}
  </svg>
);

/**
 * The per-player reminder-ping toggle. Opted-in players show it only on card
 * hover (the quiet default); an opted-out player keeps a struck bell visible so
 * you can see at a glance who {missing} won't ping.
 */
function PingToggle(props: { id: string }) {
  const optedIn = () => playerPingOptedIn(props.id);
  return (
    <button
      class={`p-1 rounded transition-colors flex-shrink-0 ${
        optedIn()
          ? 'text-text-muted hover:text-text-primary hover:bg-white/5 opacity-0 group-hover:opacity-100 focus-visible:opacity-100'
          : 'text-text-muted hover:text-text-primary hover:bg-white/5'
      }`}
      title={optedIn() ? 'Opted into reminder pings — click to opt out' : "Opted out of reminder pings — {missing} won't list them. Click to opt back in."}
      aria-label={optedIn() ? 'Opt out of reminder pings' : 'Opt into reminder pings'}
      onClick={() => setPlayerPing(props.id, !optedIn())}
    >
      <BellIcon off={!optedIn()} />
    </button>
  );
}

// ─── Cards ───────────────────────────────────────────────────

/** A team of one — rendered as a plain player card (no team name). */
function SoloCard(props: { team: HostTeam; selected: boolean; onToggleSelect: () => void }) {
  const id = () => props.team.memberIds[0];
  const out = () => teamEliminated(props.team);
  return (
    <div
      class={`group relative flex items-center gap-2.5 px-2.5 py-2 rounded-lg border transition-colors
              ${props.selected ? 'border-accent-blue/60 bg-accent-blue/10' : 'border-white/10 bg-bg-tertiary/40 hover:border-white/20'}`}
    >
      <button
        class={`flex-shrink-0 transition-opacity ${props.selected ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'}`}
        title={props.selected ? 'Deselect' : 'Select to group into a team'}
        onClick={() => props.onToggleSelect()}
      >
        <span
          class={`block w-4 h-4 rounded border ${props.selected ? 'bg-accent-blue border-accent-blue' : 'border-white/30'} flex items-center justify-center`}
        >
          <Show when={props.selected}>
            <svg class="w-3 h-3 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="3" d="M5 13l4 4L19 7" />
            </svg>
          </Show>
        </span>
      </button>
      <Avatar id={id()} dim={out()} />
      <PlayerFields id={id()} />
      <Show when={out()}>
        <span class="text-[9px] uppercase tracking-wide font-semibold text-text-muted bg-white/5 px-1.5 py-0.5 rounded flex-shrink-0 self-start">Out</span>
      </Show>
      <PingToggle id={id()} />
      <IconButton title="Remove from roster" danger onClick={() => removeRosterMember(id())}>
        <XIcon />
      </IconButton>
    </div>
  );
}

/** A team of 2+ — a card with a name and member rows. */
function TeamCard(props: { team: HostTeam }) {
  const [adding, setAdding] = createSignal('');
  const out = () => teamEliminated(props.team);
  const autoLabel = () => props.team.memberIds.map(playerName).join(' + ');

  function commitAdd() {
    const v = adding().trim();
    if (v) addTeamMember(props.team.id, v);
    setAdding('');
  }

  return (
    <div class={`rounded-lg border ${out() ? 'border-white/10 opacity-70' : 'border-accent-purple/30'} bg-bg-tertiary/40 overflow-hidden`}>
      <div class="flex items-center gap-2 px-2.5 py-1.5 bg-white/[0.03] border-b border-white/5">
        <svg class="w-4 h-4 text-accent-purple flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path
            stroke-linecap="round"
            stroke-linejoin="round"
            stroke-width="2"
            d="M17 20h5v-2a4 4 0 00-3-3.87M9 20H4v-2a4 4 0 013-3.87m6-1.13a4 4 0 10-4-4 4 4 0 004 4zm6 0a3 3 0 10-3-3"
          />
        </svg>
        <Field
          value={props.team.name ?? ''}
          placeholder={autoLabel()}
          class="text-sm font-semibold text-text-primary flex-1"
          ariaLabel="Team name"
          onCommit={(v) => renameTeam(props.team.id, v)}
        />
        <span class="text-[10px] text-text-muted flex-shrink-0">{props.team.memberIds.length} players</span>
        <Show when={out()}>
          <span class="text-[9px] uppercase tracking-wide font-semibold text-text-muted bg-white/5 px-1.5 py-0.5 rounded">Out</span>
        </Show>
        <IconButton title="Disband — split into solo players" onClick={() => disbandTeam(props.team.id)}>
          <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M13 7l-2 10M7 7l-1 4m12-4l1 4M4 7h16" />
          </svg>
        </IconButton>
      </div>
      <div class="divide-y divide-white/5">
        <For each={props.team.memberIds}>
          {(id) => (
            <div class="group flex items-center gap-2.5 px-2.5 py-1.5">
              <Avatar id={id} size="sm" dim={out()} />
              <PlayerFields id={id} />
              <PingToggle id={id} />
              <IconButton title="Remove from team" danger onClick={() => removeRosterMember(id)}>
                <XIcon />
              </IconButton>
            </div>
          )}
        </For>
      </div>
      <div class="px-2.5 py-1.5">
        <input
          class="w-full bg-transparent text-xs text-text-secondary placeholder:text-text-muted/60 px-1 py-0.5 rounded border border-transparent hover:border-white/10 focus:bg-bg-tertiary focus:border-accent-blue/50 focus:outline-none transition-colors"
          placeholder="+ add a member…"
          value={adding()}
          onInput={(e) => setAdding(e.currentTarget.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') commitAdd();
          }}
          onBlur={commitAdd}
        />
      </div>
    </div>
  );
}

/** A knocked-out competitor, read-only and dimmed. */
function EliminatedCard(props: { memberIds: string[] }) {
  const solo = () => props.memberIds.length === 1;
  return (
    <div class="flex items-center gap-2.5 px-2.5 py-2 rounded-lg border border-white/5 bg-white/[0.02]">
      <div class="flex -space-x-2">
        <For each={props.memberIds.slice(0, 3)}>{(id) => <Avatar id={id} size="sm" dim />}</For>
      </div>
      <span class="text-sm text-text-muted line-through flex-1 min-w-0 truncate">
        <FlagName text={props.memberIds.map(playerName).join(solo() ? '' : ' + ')} />
      </span>
      <span class="text-[9px] uppercase tracking-wide font-semibold text-text-muted bg-white/5 px-1.5 py-0.5 rounded flex-shrink-0">Eliminated</span>
    </div>
  );
}

// ─── The unified roster manager ──────────────────────────────

export function PlayerRoster() {
  const [addDraft, setAddDraft] = createSignal('');
  const [selected, setSelected] = createSignal<Set<string>>(new Set<string>());
  const [pasting, setPasting] = createSignal(false);
  const [pasteDraft, setPasteDraft] = createSignal('');

  // Eliminated competitors move to their own section below (even while still
  // listed in teams), so the active list is the still-in-the-running teams.
  const activeTeams = createMemo(() => teams().filter((t) => !teamEliminated(t)));
  const solos = createMemo(() => activeTeams().filter((t) => t.memberIds.length === 1));
  const multi = createMemo(() => activeTeams().filter((t) => t.memberIds.length > 1));
  const playerCount = createMemo(() => activeTeams().reduce((n, t) => n + t.memberIds.length, 0));

  function toggleSelect(teamId: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      next.has(teamId) ? next.delete(teamId) : next.add(teamId);
      return next;
    });
  }

  function addFromDraft() {
    const v = addDraft().trim();
    if (!v) return;
    // Allow comma/newline-separated quick entry of several players at once.
    v.split(/[,\n]/)
      .map((s) => s.trim())
      .filter(Boolean)
      .forEach(addRosterPlayer);
    setAddDraft('');
  }

  function makeTeam() {
    const teamIds = [...selected()];
    // Each selected card is a solo team → collect their single member ids.
    const memberIds = teamIds.map((tid) => solos().find((t) => t.id === tid)?.memberIds[0]).filter((x): x is string => !!x);
    if (memberIds.length >= 1) groupIntoTeam(memberIds);
    setSelected(new Set<string>());
  }

  /** Selected solo cards are the SAME person: merge them into one player,
   *  linking every round they appear in under any of their names. The
   *  FIRST-selected card is the keeper — its name stays, the rest become
   *  aliases. */
  async function mergeSelected() {
    const names = [...selected()]
      .map((tid) => solos().find((t) => t.id === tid)?.memberIds[0])
      .filter((x): x is string => !!x)
      .map(playerName);
    if (names.length < 2) return;
    const [keep, ...rest] = names;
    if (
      !window.confirm(
        `Merge ${rest.join(', ')} into "${keep}"? They'll count as one player — "${keep}" stays, the others become past names, and every round re-links to them.`,
      )
    )
      return;
    const stats = await rebuildIdentityFromSubmissions([names]);
    setRebuiltMsg(`Merged into "${keep}"${stats.entriesRelinked ? ` · re-linked ${stats.entriesRelinked}` : ''}`);
    setTimeout(() => setRebuiltMsg(''), 4000);
    setSelected(new Set<string>());
  }

  async function rebuildAndDedupe() {
    if (
      !window.confirm(
        'Rebuild players from submissions? This merges duplicate players the old migration created and re-links every round to the right person. Scores are unchanged.',
      )
    )
      return;
    const stats = await rebuildIdentityFromSubmissions();
    setRebuiltMsg(
      stats.merged || stats.entriesRelinked
        ? `Merged ${stats.merged} duplicate${stats.merged === 1 ? '' : 's'}, re-linked ${stats.entriesRelinked} submission${stats.entriesRelinked === 1 ? '' : 's'}`
        : 'No duplicates found — everything was already linked',
    );
    setTimeout(() => setRebuiltMsg(''), 5000);
  }

  function importPaste() {
    const lines = pasteDraft()
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
    for (const line of lines) {
      // Split only on the FIRST comma or tab (the deliberate "Name, handle"
      // separator). Discord names routinely contain ; | and other decorative
      // characters, so those must NOT chop the name.
      const sep = line.search(/[,\t]/);
      const name = (sep === -1 ? line : line.slice(0, sep)).trim();
      const handle = (sep === -1 ? '' : line.slice(sep + 1)).trim();
      // The store's actions read the engine, so the player added here is there for the handle.
      const id = addRosterPlayer(name);
      if (id && handle) updatePlayer(id, { username: handle });
    }
    setPasteDraft('');
    setPasting(false);
  }

  const eliminated = createMemo(() => eliminatedPool());

  /** How many rostered players are opted out of reminder pings right now. */
  const optedOutCount = createMemo(() => rosterIds().filter((id) => !playerPingOptedIn(id)).length);

  // Recovery: rebuild the roster from submissions (the manual replacement for
  // the old silent load-time migration), and a full clear to start from scratch.
  const [rebuiltMsg, setRebuiltMsg] = createSignal('');
  function rebuildFromSubmissions() {
    const n = importPlayersFromSubmissions();
    setRebuiltMsg(n === 0 ? 'Everyone already listed' : `Added ${n} player${n === 1 ? '' : 's'}`);
    setTimeout(() => setRebuiltMsg(''), 4000);
  }
  function clearAll() {
    if (window.confirm("Remove every player from this competition's roster? Their identities are kept, and you can rebuild from submissions.")) clearRoster();
  }

  const summary = () => {
    const p = playerCount();
    const t = multi().length;
    const base = `${p} player${p === 1 ? '' : 's'}${t ? ` · ${t} team${t === 1 ? '' : 's'}` : ''}`;
    const e = eliminated().length;
    return e ? `${base} · ${e} out` : base;
  };

  return (
    <Card title="Players & teams" collapsible storageKey="host_setup_roster" headerRight={<span class="text-[11px] text-text-muted">{summary()}</span>}>
      <div class="space-y-3">
        {/* Add bar */}
        <div class="flex items-center gap-2">
          <div class="flex-1 flex items-center gap-2 px-2.5 py-1.5 rounded-lg bg-bg-tertiary border border-white/10 focus-within:border-accent-blue/50 transition-colors">
            <svg class="w-4 h-4 text-text-muted flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path
                stroke-linecap="round"
                stroke-linejoin="round"
                stroke-width="2"
                d="M18 9v3m0 0v3m0-3h3m-3 0h-3m-2-5a4 4 0 11-8 0 4 4 0 018 0zM3 20a6 6 0 0112 0v1H3v-1z"
              />
            </svg>
            <input
              class="flex-1 min-w-0 bg-transparent text-sm text-text-primary placeholder:text-text-muted focus:outline-none"
              placeholder="Add a player by name — Enter (or paste several, comma-separated)"
              value={addDraft()}
              onInput={(e) => setAddDraft(e.currentTarget.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') addFromDraft();
              }}
            />
          </div>
          <button
            class="text-[11px] text-accent-blue hover:text-accent-blue/80 transition-colors flex-shrink-0 whitespace-nowrap"
            onClick={() => {
              setPasteDraft('');
              setPasting((p) => !p);
            }}
          >
            {pasting() ? 'Close' : 'Paste list'}
          </button>
        </div>

        {/* Freeze the roster — no auto-adds from submissions/migrations */}
        <label class="flex items-start gap-2 text-[11px] text-text-muted cursor-pointer select-none">
          <input
            type="checkbox"
            class="mt-0.5 rounded border-white/20 flex-shrink-0"
            checked={lockRoster()}
            onChange={(e) => setLockRoster(e.currentTarget.checked)}
          />
          <span>
            <span class="text-text-secondary font-medium">Don't allow new players</span> — only players added here count. Submissions from anyone else are
            flagged in review, never auto-added (good for a gauntlet after round 1).
          </span>
        </label>

        {/* Reminder-ping consent — the default for undecided players + bulk flips.
            Per-player choices live on each card (the bell). */}
        <div class="flex items-start gap-2 text-[11px] text-text-muted">
          <input
            type="checkbox"
            id="ping-default"
            class="mt-0.5 rounded border-white/20 flex-shrink-0 cursor-pointer"
            checked={pingDefaultOptIn()}
            onChange={(e) => setPingDefaultOptIn(e.currentTarget.checked)}
          />
          <span>
            <label for="ping-default" class="text-text-secondary font-medium cursor-pointer select-none">
              Ping players by default
            </label>{' '}
            — reminder {'{missing}'} @mentions only opted-in players; the bell on a card flips one.
            <Show when={optedOutCount() > 0}>
              <span class="text-text-secondary"> {optedOutCount()} opted out.</span>
            </Show>{' '}
            <span class="whitespace-nowrap">
              <button
                class="text-text-muted hover:text-accent-blue transition-colors underline decoration-dotted underline-offset-2"
                onClick={() => setAllPings(true)}
              >
                Opt everyone in
              </button>
              {' · '}
              <button
                class="text-text-muted hover:text-accent-blue transition-colors underline decoration-dotted underline-offset-2"
                onClick={() => setAllPings(false)}
              >
                opt everyone out
              </button>
            </span>
          </span>
        </div>

        {/* Bulk paste */}
        <Show when={pasting()}>
          <div class="space-y-1.5">
            <textarea
              class="w-full px-3 py-2 bg-bg-tertiary border border-white/10 rounded-lg text-xs font-mono text-text-primary h-24 resize-y focus:outline-none focus:border-accent-blue/50"
              placeholder={'Alice, @alice\nBob, ' + '100000' + '000000' + '000002' + '\nCarol'}
              value={pasteDraft()}
              onInput={(e) => setPasteDraft(e.currentTarget.value)}
            />
            <div class="flex items-center gap-2">
              <Button size="sm" disabled={!pasteDraft().trim()} onClick={importPaste}>
                Add players
              </Button>
              <span class="text-[11px] text-text-muted">
                One per line: <span class="font-mono">Name, handle</span> — the handle is optional.
              </span>
            </div>
          </div>
        </Show>

        {/* Empty state */}
        <Show when={teams().length === 0}>
          <p class="text-xs text-text-muted py-2 text-center">
            No players yet. Add them above — for standard games the roster also fills in automatically as people submit.
          </p>
        </Show>

        {/* Teams (2+) first, then solo players */}
        <Show when={multi().length > 0}>
          <div class="space-y-2">
            <For each={multi()}>{(team) => <TeamCard team={team} />}</For>
          </div>
        </Show>

        <Show when={solos().length > 0}>
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <For each={solos()}>{(team) => <SoloCard team={team} selected={selected().has(team.id)} onToggleSelect={() => toggleSelect(team.id)} />}</For>
          </div>
        </Show>

        {/* Eliminated pool (gauntlet / knockout) */}
        <Show when={eliminated().length > 0}>
          <div class="pt-2 border-t border-white/5 space-y-2">
            <div class="flex items-center gap-2 text-[11px] font-medium text-text-muted uppercase tracking-wide">
              <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  stroke-width="2"
                  d="M18.364 18.364A9 9 0 005.636 5.636m12.728 12.728A9 9 0 015.636 5.636m12.728 12.728L5.636 5.636"
                />
              </svg>
              Eliminated ({eliminated().length})
            </div>
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <For each={eliminated()}>{(c) => <EliminatedCard memberIds={c.memberIds} />}</For>
            </div>
          </div>
        </Show>

        {/* Recovery tools — rebuild the roster from submissions, or clear it */}
        <div class="pt-2 border-t border-white/5 flex items-center gap-3 flex-wrap text-[11px]">
          <button
            class="flex items-center gap-1 text-text-muted hover:text-accent-blue transition-colors"
            onClick={rebuildFromSubmissions}
            title="Scan every submission (this competition's rounds + the current thread) and add any player who's missing from the roster. Additive and safe to re-run."
          >
            <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path
                stroke-linecap="round"
                stroke-linejoin="round"
                stroke-width="2"
                d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15"
              />
            </svg>
            Create player list from submissions
          </button>
          <button
            class="flex items-center gap-1 text-text-muted hover:text-accent-blue transition-colors"
            onClick={rebuildAndDedupe}
            title="Re-derive players from every submission, merging duplicates the old migration created and re-linking each round to the right person. Scores are unchanged; standings recombine. Safe to re-run."
          >
            <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M8 7h12m0 0l-4-4m4 4l-4 4m4 6H4m0 0l4 4m-4-4l4-4" />
            </svg>
            Rebuild &amp; merge duplicates
          </button>
          <Show when={rebuiltMsg()}>
            <span class="text-accent-green">{rebuiltMsg()}</span>
          </Show>
          <Show when={teams().length > 0}>
            <button class="ml-auto text-text-muted hover:text-accent-red transition-colors" onClick={clearAll}>
              Clear all
            </button>
          </Show>
        </div>
      </div>

      {/* Floating group-action bar */}
      <Show when={selected().size > 0}>
        <div class="sticky bottom-2 mt-3 flex items-center justify-between gap-3 px-3 py-2 rounded-lg bg-accent-blue/15 border border-accent-blue/40 backdrop-blur">
          <span class="text-xs text-text-secondary">{selected().size} selected</span>
          <div class="flex items-center gap-2">
            <button class="text-xs text-text-muted hover:text-text-primary" onClick={() => setSelected(new Set<string>())}>
              Cancel
            </button>
            <Show when={selected().size >= 2}>
              <button
                class="text-xs text-text-secondary hover:text-text-primary"
                onClick={mergeSelected}
                title="These are the same person (e.g. a name change across rounds) — merge them and re-link every round."
              >
                Same person
              </button>
            </Show>
            <Button size="sm" onClick={makeTeam}>
              Make a team
            </Button>
          </div>
        </div>
      </Show>
    </Card>
  );
}
