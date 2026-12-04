import { createSignal, createMemo, Show, For } from 'solid-js';
import { Card } from '@tpg-kit/ui';
import { FlagName } from '@tpg-kit/ui';
import {
  competitionFormat,
  viewedRound,
  isViewedRoundLocked,
  manualEliminations,
  viewedRoundOutcome,
  viewedRoundField,
  competitorName,
  addManualElimination,
  removeManualElimination,
  setManualEliminationReason,
} from '../stores/host';
import { competitorKey } from '@tpg-kit/scoring';
import { formatDistance } from '@tpg-kit/shell/settings';

const inputClass =
  'w-full px-2.5 py-1.5 bg-bg-tertiary border border-white/10 rounded-lg text-xs text-text-primary placeholder:text-text-muted focus:outline-none focus:border-accent-blue/50';

/** "worst 2" / "worst 25%" — what the format's own cut takes each round. */
function cutLabel(): string {
  const f = competitionFormat();
  return f.eliminateMode === 'percent' ? `the worst ${f.eliminatePercent ?? 0}%` : `the worst ${f.eliminateCount ?? 1}`;
}

/**
 * Who leaves at the end of this round — the format's cut, plus anyone the host
 * takes out by hand.
 *
 * Gauntlet's rules eliminate a fixed slice each round, but real rounds need
 * more than that sometimes: someone never submitted, someone broke a rule,
 * someone forfeited. Picks made here are attributed to the round on screen and
 * go out ON TOP of the cut — the cut still runs at full size over whoever is
 * left. Locked rounds show the frozen result, read-only.
 */
export function EliminationsCard() {
  const [pick, setPick] = createSignal('');

  const gauntlet = () => competitionFormat().mode === 'gauntlet';
  const locked = () => isViewedRoundLocked();

  const outcome = createMemo(() => (gauntlet() ? viewedRoundOutcome() : null));
  const manual = createMemo(() => manualEliminations());
  const manualKeys = createMemo(() => new Set(manual().map((m) => m.key)));

  /** Competitor key → this round's row, for distances and no-show detection. */
  const rowByKey = createMemo(() => {
    const m = new Map<string, { distanceKm: number }>();
    for (const row of outcome()?.rows ?? []) m.set(competitorKey(row.playerIds ?? []), row);
    return m;
  });

  /** The cut the rules take — everything eliminated that the host didn't pick. */
  const byRules = createMemo(() => (outcome()?.eliminated ?? []).filter((k) => !manualKeys().has(k)));

  /** Still standing after the host's picks — who the picker can still offer. */
  const remaining = createMemo(() => viewedRoundField().filter((c) => !manualKeys().has(c.key)));

  /** The picks alone have taken the whole field — nobody is left to play on. */
  const wipeout = createMemo(() => manual().length > 0 && remaining().length === 0);

  const summary = () => {
    const hand = manual().length;
    const rules = byRules().length;
    if (!rules && !hand) return 'nobody out';
    const bits: string[] = [];
    if (rules) bits.push(`${rules} by the rules`);
    if (hand) bits.push(`${hand} by hand`);
    return bits.join(' · ');
  };

  /** "· 412 km" for a submitter, "· no submission" for a no-show. */
  const detail = (key: string) => {
    const row = rowByKey().get(key);
    return row ? formatDistance(row.distanceKm) : 'no submission';
  };

  return (
    <Show when={gauntlet()}>
      <Card
        title={`Eliminations${viewedRound() ? ` · Round ${viewedRound()!.index}` : ''}`}
        collapsible
        defaultCollapsed
        standalone
        storageKey="host_lb_eliminations"
        headerRight={<span class={`text-[11px] ${manual().length > 0 ? 'text-accent-orange' : 'text-text-muted'}`}>{summary()}</span>}
      >
        <div class="space-y-3">
          {/* ── The rules' own cut ── */}
          <div class="space-y-1.5">
            <div class="text-[11px] font-medium text-text-secondary uppercase tracking-wide">By the rules — {cutLabel()}</div>
            <Show
              when={byRules().length > 0}
              fallback={<p class="text-[11px] text-text-muted">{locked() ? 'The cut took nobody this round.' : 'Nobody is facing the cut yet.'}</p>}
            >
              <div class="space-y-1">
                <For each={byRules()}>
                  {(key) => (
                    <div class="flex items-center gap-2 px-2.5 py-1.5 rounded-lg bg-bg-tertiary/40 text-xs">
                      <svg class="w-3.5 h-3.5 flex-shrink-0 text-accent-red" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12" />
                      </svg>
                      <span class="flex-1 min-w-0 truncate text-text-primary">
                        <FlagName text={competitorName(key)} />
                      </span>
                      <span class="text-[11px] text-text-muted flex-shrink-0">{detail(key)}</span>
                    </div>
                  )}
                </For>
              </div>
            </Show>
            <Show when={!locked()}>
              <p class="text-[11px] text-text-muted">Provisional — this settles when you lock the round.</p>
            </Show>
          </div>

          {/* ── The host's own picks ── */}
          <div class="space-y-1.5 pt-2 border-t border-white/5">
            <div class="text-[11px] font-medium text-text-secondary uppercase tracking-wide">By hand — on top of the cut</div>

            <Show when={manual().length > 0}>
              <div class="space-y-1">
                <For each={manual()}>
                  {(m) => (
                    <div class="flex items-center gap-2 px-2.5 py-1.5 rounded-lg bg-bg-tertiary/40">
                      {/* Same mark as the rules' cut — however they left, they're out. */}
                      <svg class="w-3.5 h-3.5 flex-shrink-0 text-accent-red" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12" />
                      </svg>
                      <span class="text-xs text-text-primary truncate max-w-[8rem] flex-shrink-0">
                        <FlagName text={competitorName(m.key)} />
                      </span>
                      <Show when={!locked()} fallback={<span class="flex-1 min-w-0 truncate text-[11px] text-text-muted">{m.reason || detail(m.key)}</span>}>
                        <input
                          class={`${inputClass} flex-1 min-w-0`}
                          placeholder={`why? e.g. ${detail(m.key)}`}
                          value={m.reason ?? ''}
                          title="Shown in the round recap and on your public board"
                          onChange={(e) => setManualEliminationReason(m.key, e.currentTarget.value)}
                        />
                        <button
                          class="p-1 rounded text-text-muted hover:text-accent-red hover:bg-accent-red/10 flex-shrink-0 transition-colors"
                          title="Put them back in the running"
                          aria-label={`Reinstate ${competitorName(m.key)}`}
                          onClick={() => removeManualElimination(m.key)}
                        >
                          <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12" />
                          </svg>
                        </button>
                      </Show>
                    </div>
                  )}
                </For>
              </div>
            </Show>

            <Show
              when={!locked()}
              fallback={
                <Show when={manual().length === 0}>
                  <p class="text-[11px] text-text-muted">Nobody was taken out by hand this round.</p>
                </Show>
              }
            >
              <Show when={remaining().length > 0}>
                <select
                  class={inputClass}
                  value={pick()}
                  onChange={(e) => {
                    const key = e.currentTarget.value;
                    if (key) addManualElimination(key);
                    setPick('');
                  }}
                >
                  <option value="">Eliminate someone this round…</option>
                  <For each={remaining()}>
                    {(c) => (
                      <option value={c.key}>
                        {competitorName(c.key)}
                        {rowByKey().has(c.key) ? '' : ' — no submission'}
                      </option>
                    )}
                  </For>
                </select>
                <p class="text-[11px] text-text-muted">
                  They're out at the end of Round {viewedRound()?.index} — the rules' cut still takes {cutLabel()} of whoever is left, so this makes the round
                  bigger, not different.
                </p>
              </Show>
            </Show>

            <Show when={wipeout()}>
              <p class="text-[11px] text-accent-orange">That's everyone still standing — lock this and the competition ends with no survivors.</p>
            </Show>
          </div>

          <Show when={locked()}>
            <p class="text-[11px] text-text-muted pt-1 border-t border-white/5">
              This round is locked. Unlock it above to change who goes out — your picks are kept, the results just recompute around them.
            </p>
          </Show>
        </div>
      </Card>
    </Show>
  );
}
