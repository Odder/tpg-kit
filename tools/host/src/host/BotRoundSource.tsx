// Submissions, for a competition on the TPG bot: one quiet line saying where the
// round on screen takes its posts from, with the rare "take them from another
// round" behind a small link, and what's changed on the bot since a round was
// locked (with the way to act on it). Connecting a game lives on Setup.

import { createMemo, createSignal, For, Show } from 'solid-js';
import { botLink, claimContext, currentRound, rounds, setBotRound, unlockRound, viewedRound } from '../stores/host';
import { botSeasonRounds, botSyncState, syncBotNow } from '../stores/host-bot';

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`;

export function BotRoundSource() {
  const [changing, setChanging] = createSignal(false);
  const claimed = () => viewedRound()?.botRoundId ?? '';
  const claimedRound = () => botSeasonRounds().find((round) => round.id === claimed());
  const isCurrent = () => !!viewedRound() && viewedRound()?.id === currentRound()?.id;
  const locked = () => viewedRound()?.status === 'locked';
  /** Bot rounds a round of this competition already takes its posts from. */
  const inUse = createMemo(() => new Set(rounds().flatMap((round) => (round.botRoundId ? [round.botRoundId] : []))));

  const source = () => {
    if (claimed()) {
      const round = claimedRound();
      return round ? `${round.title} on Discord${round.status === 'open' ? ' (open)' : round.status === 'closed' ? ' (closed)' : ''}` : 'a round on Discord';
    }
    return isCurrent() && !locked() ? 'the round open on Discord, once there is one' : 'nowhere: it was never on Discord';
  };

  const differences = () => {
    const state = botSyncState();
    return state.kind === 'locked' ? state.differences : null;
  };
  const lockedLine = () => {
    const found = differences();
    if (!found) return null;
    const { changed, added } = found;
    if (changed + added === 0) return null;
    const parts = [changed && `${plural(changed, 'post')} changed`, added && `${added} new`].filter(Boolean);
    return `Since you locked this round, on the bot: ${parts.join(', ')}. Your results stay as they are.`;
  };
  const gone = () => differences()?.gone ?? 0;

  return (
    <Show when={botLink()}>
      <div class="space-y-1.5 text-[11px]">
        <div class="flex items-start gap-1.5 text-text-muted">
          <svg class="w-3.5 h-3.5 mt-px flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path
              stroke-linecap="round"
              stroke-linejoin="round"
              stroke-width="2"
              d="M13.828 10.172a4 4 0 00-5.656 0l-4 4a4 4 0 105.656 5.656l1.102-1.101m-.758-4.899a4 4 0 005.656 0l4-4a4 4 0 00-5.656-5.656l-1.1 1.1"
            />
          </svg>
          <span class="min-w-0">
            Round {viewedRound()?.index} takes its posts from {source()}.{' '}
            <Show when={!locked()}>
              <button type="button" class="text-accent-blue hover:text-accent-blue/80" onClick={() => setChanging((open) => !open)}>
                {changing() ? 'Done' : 'Change'}
              </button>
            </Show>
          </span>
        </div>

        <Show when={changing() && !locked()}>
          <label class="block pl-5">
            <span class="block text-text-muted mb-0.5">Rarely needed: a round started here, or opened on Discord, is matched up by itself.</span>
            <select
              class="w-full px-2 py-1 text-xs rounded-md bg-bg-primary border border-white/15 text-text-primary"
              onChange={(event) => {
                setBotRound(claimContext(), event.currentTarget.value || undefined);
                void syncBotNow();
              }}
            >
              <option value="" selected={!claimed()}>
                Nothing yet
              </option>
              <For each={botSeasonRounds()}>
                {(round) => (
                  <option value={round.id} selected={round.id === claimed()} disabled={round.id !== claimed() && inUse().has(round.id)}>
                    {round.title}
                    {round.status === 'open' ? ' (open)' : round.status === 'scheduled' ? ' (opens by itself)' : ''}
                  </option>
                )}
              </For>
            </select>
          </label>
        </Show>

        <Show when={lockedLine()}>{(line) => <p class="text-accent-orange">{line()}</p>}</Show>
        <Show when={gone() > 0}>
          <div class="space-y-1 rounded-md bg-accent-orange/10 border border-accent-orange/30 px-2 py-1.5 text-accent-orange">
            <p>
              {gone() === 1 ? 'One post has' : `${gone()} posts have`} gone from the bot since you locked this round: deleted, or the player asked to be
              removed. Unlocking this round takes them out. Then lock it again, and update the board if it's published.
            </p>
            <button
              type="button"
              class="font-medium underline hover:text-text-primary"
              onClick={() => {
                const id = viewedRound()?.id;
                if (id) unlockRound(id);
              }}
            >
              Unlock to take them out
            </button>
          </div>
        </Show>
      </div>
    </Show>
  );
}
