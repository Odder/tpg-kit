import { createSignal, createMemo, Show, For } from 'solid-js';
import { extractRandomness, roundUrl } from '@tpg-kit/fairdraw';

/**
 * The friendly "fetch the randomness yourself" flow, shown when the verifier is
 * offline or drand can't be reached automatically. The user opens the round(s)
 * on any connected device, pastes whatever they see, and we pull the randomness
 * out for them — no need to know what a signature or a hex string is.
 *
 * Handles multi-round draws (big rounds mix several drand rounds for entropy):
 * paste all of them into one box in any order; we match each by its round number.
 *
 * Shared by the in-app verifier (/verify) and the offline single-file verifier.
 */
export function ManualBeacon(props: {
  /** The consecutive rounds this draw needs, in order. */
  rounds: number[];
  chainHash: string;
  offline?: boolean;
  busy?: boolean;
  /** Called with one randomness hex per round, in `rounds` order. */
  onVerify: (randomnessHexByRound: string[]) => void;
}) {
  const [text, setText] = createSignal('');
  const multi = () => props.rounds.length > 1;

  /** round → randomness, gathered from every {…} block (or a bare value if single). */
  const collected = createMemo(() => {
    const map = new Map<number, string>();
    const t = text().trim();
    if (!t) return map;
    const needed = new Set(props.rounds);
    const blocks = t.match(/\{[^{}]*\}/g);
    let tagged = false;
    if (blocks) {
      for (const b of blocks) {
        try {
          const j = JSON.parse(b);
          if (typeof j?.round === 'number') tagged = true;
          if (typeof j?.round === 'number' && needed.has(j.round)) {
            const r = extractRandomness(b);
            if (r) map.set(j.round, r);
          }
        } catch { /* skip a non-JSON block */ }
      }
    }
    // Single-round draws also accept a bare value (hex / signature) with no round tag, and only
    // then: a paste that names another round is refused, never read as this one (D62).
    if (map.size === 0 && props.rounds.length === 1 && !tagged) {
      const r = extractRandomness(t);
      if (r) map.set(props.rounds[0], r);
    }
    return map;
  });

  const foundCount = () => collected().size;
  const ready = () => props.rounds.every(r => collected().has(r));

  /** Rounds the user pasted that this draw doesn't need (likely the wrong ones). */
  const wrongRounds = createMemo(() => {
    const needed = new Set(props.rounds);
    const extra = new Set<number>();
    for (const b of text().match(/\{[^{}]*\}/g) ?? []) {
      try { const j = JSON.parse(b); if (typeof j?.round === 'number' && !needed.has(j.round)) extra.add(j.round); } catch { /* ignore */ }
    }
    return [...extra];
  });
  /** A single-round draw's paste that names other rounds only: refused, saying which round it needs (D62). */
  const wrongRoundOnly = () => !multi() && foundCount() === 0 && wrongRounds().length > 0;

  function submit() {
    if (!ready()) return;
    props.onVerify(props.rounds.map(r => collected().get(r)!));
  }

  return (
    <div class="space-y-2.5">
      <Show when={props.offline}>
        <div class="text-[11px] text-accent-orange bg-accent-orange/10 border border-accent-orange/30 rounded-lg px-3 py-2">
          You're offline, so the result can't be fetched automatically — but you can still verify it.
          Grab the {multi() ? 'rounds' : 'randomness'} from drand on any connected device (even your phone) and paste {multi() ? 'them' : 'it'} below.
        </div>
      </Show>

      <div class="text-xs font-medium text-text-secondary">
        Step 1 — open the drand {multi() ? `${props.rounds.length} rounds` : 'round'}
      </div>
      <Show
        when={multi()}
        fallback={
          <div class="flex flex-wrap items-center gap-2">
            <a href={roundUrl(props.rounds[0])} target="_blank" rel="noopener"
               class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-accent-blue/15 text-accent-blue text-xs font-medium hover:bg-accent-blue/25 transition-colors">
              <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M10 6H6a2 2 0 00-2 2v10a2 2 0 002 2h10a2 2 0 002-2v-4M14 4h6m0 0v6m0-6L10 14" />
              </svg>
              Open round {props.rounds[0]}
            </a>
            <a href={roundUrl(props.rounds[0], 'https://api2.drand.sh')} target="_blank" rel="noopener" class="text-[11px] text-text-muted hover:text-accent-blue">mirror</a>
          </div>
        }
      >
        <p class="text-[11px] text-text-muted">Open each one and paste them all into the box below — order doesn't matter, we match them up.</p>
        <div class="flex flex-wrap gap-1.5 max-h-28 overflow-y-auto p-1.5 rounded-lg bg-bg-tertiary/40 border border-white/10">
          <For each={props.rounds}>
            {r => (
              <a href={roundUrl(r)} target="_blank" rel="noopener"
                 class={`px-1.5 py-0.5 rounded text-[11px] font-mono transition-colors ${collected().has(r) ? 'bg-accent-green/20 text-accent-green' : 'bg-accent-blue/10 text-accent-blue hover:bg-accent-blue/20'}`}>
                {collected().has(r) ? '✓ ' : ''}{r}
              </a>
            )}
          </For>
        </div>
      </Show>

      <div class="text-xs font-medium text-text-secondary pt-1">Step 2 — paste what you see</div>
      <textarea
        class={`w-full ${multi() ? 'h-40' : 'h-24'} px-3 py-2 bg-bg-tertiary border border-white/10 rounded-lg text-xs font-mono`}
        placeholder={multi()
          ? 'Paste every round here — the whole page for each is fine.\n{"round":' + props.rounds[0] + ',"signature":"…"}\n{"round":' + (props.rounds[0] + 1) + ',"signature":"…"}'
          : 'Paste the whole page here — e.g.\n{"round":' + props.rounds[0] + ',"signature":"…"}'}
        value={text()}
        onInput={e => setText(e.currentTarget.value)}
      />

      <Show when={multi() && text().trim()}>
        <p class="text-[11px] text-text-muted">Found {foundCount()} of {props.rounds.length} rounds.</p>
      </Show>
      <Show when={text().trim() && foundCount() === 0 && !wrongRoundOnly()}>
        <p class="text-[11px] text-accent-red">Hmm, couldn't spot a round in that. Copy the whole thing from the link{multi() ? 's' : ''} above and try again.</p>
      </Show>
      <Show when={wrongRoundOnly()}>
        <p class="text-[11px] text-accent-red">This draw needs round {props.rounds[0]}, not round{wrongRounds().length === 1 ? '' : 's'} {wrongRounds().join(', ')}. Open round {props.rounds[0]} above and paste that one.</p>
      </Show>
      <Show when={wrongRounds().length > 0 && !wrongRoundOnly()}>
        <p class="text-[11px] text-accent-orange">Ignoring round{wrongRounds().length === 1 ? '' : 's'} {wrongRounds().join(', ')} — not needed for this draw.</p>
      </Show>
      <Show when={ready()}>
        <p class="text-[11px] text-accent-green">✓ Got {multi() ? `all ${props.rounds.length} rounds` : 'it'} — ready to verify.</p>
      </Show>

      <button
        class="w-full py-2 rounded-lg bg-accent-blue text-white text-sm font-medium disabled:opacity-40 disabled:cursor-not-allowed"
        disabled={!ready() || props.busy}
        onClick={submit}
      >
        {props.busy ? 'Verifying…' : 'Verify with this randomness'}
      </button>
    </div>
  );
}
