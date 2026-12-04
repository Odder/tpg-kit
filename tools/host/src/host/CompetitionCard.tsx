import { Show, For } from 'solid-js';
import { Card } from '@tpg-kit/ui';
import { competitionFormat, setCompetitionFormat } from '../stores/host';
import { formatLabel, isFormatActive } from '@tpg-kit/scoring';
import type { FormatMode, GauntletBasis, SeedingMode } from '@tpg-kit/scoring';
import { flagEnabled } from '@tpg-kit/shell/flags';

// No w-full — these inputs are fixed-width (w-16/w-20) next to segmented toggles.
const inputClass = 'px-2.5 py-1.5 bg-bg-tertiary border border-white/10 rounded-lg text-sm text-text-primary focus:outline-none focus:border-accent-blue/50';

const MODES: { id: FormatMode; label: string; blurb: string }[] = [
  { id: 'standard', label: 'Standard', blurb: 'Everyone plays every round; cumulative points decide it.' },
  { id: 'gauntlet', label: 'Gauntlet', blurb: 'The worst each round are eliminated until one remains.' },
  { id: 'tournament', label: 'Tournament', blurb: "Knockout bracket — lose a match (fewer points) and you're out." },
  { id: 'group', label: 'Group stage', blurb: "Round-robin within each team; find each team's best." },
  { id: 'swiss', label: 'Swiss', blurb: 'Paired by running record each round; no eliminations.' },
];

const BASES: { id: GauntletBasis; label: string }[] = [
  { id: 'round', label: 'This round' },
  { id: 'rollingAvg', label: 'Rolling avg' },
  { id: 'rollingSum', label: 'Rolling sum' },
];

const SEEDINGS: { id: SeedingMode; label: string }[] = [
  { id: 'standings', label: 'Standings' },
  { id: 'random', label: 'Random' },
  { id: 'roster', label: 'Roster' },
];

/** Segmented "how to seed the bracket / first Swiss round" control. */
function SeedingControl() {
  const fmt = competitionFormat;
  return (
    <div class="space-y-1">
      <span class="text-[11px] text-text-muted">Seeding</span>
      <div class="flex rounded-lg overflow-hidden border border-white/10">
        <For each={SEEDINGS}>
          {(opt) => (
            <button
              class={`flex-1 px-2 py-1.5 text-xs ${
                (fmt().seeding ?? 'standings') === opt.id ? 'bg-accent-blue text-white' : 'bg-bg-tertiary text-text-secondary hover:text-text-primary'
              }`}
              onClick={() => setCompetitionFormat({ seeding: opt.id })}
            >
              {opt.label}
            </button>
          )}
        </For>
      </div>
    </div>
  );
}

/** Competition format picker — sits at the top of the Setup page. */
export function CompetitionCard() {
  const fmt = competitionFormat;
  const mode = () => fmt().mode;
  const blurb = () => MODES.find((m) => m.id === mode())?.blurb ?? '';

  return (
    <Card
      title="Competition"
      collapsible
      defaultCollapsed
      storageKey="host_gen_competition"
      collapsedContent={<div class="px-4 py-2 text-[11px] text-text-muted -mt-px">{formatLabel(fmt())}</div>}
    >
      <div class="space-y-3">
        {/* Mode picker */}
        <div class="grid grid-cols-2 gap-1.5">
          <For each={MODES}>
            {(m) => {
              const active = () => mode() === m.id;
              // A parked format the competition is ALREADY running stays
              // selectable — the flag hides picking one, it doesn't strand a
              // context that is playing as one.
              const enabled = () => isFormatActive(m.id, { pairingFormats: flagEnabled('pairingFormats') }) || active();
              return (
                <button
                  class={`relative px-2.5 py-1.5 rounded-lg text-xs font-medium text-left border transition-colors ${
                    active()
                      ? 'bg-accent-blue text-white border-accent-blue'
                      : enabled()
                        ? 'bg-bg-tertiary border-white/10 text-text-secondary hover:text-text-primary hover:border-white/20'
                        : 'bg-bg-tertiary/40 border-white/5 text-text-muted cursor-not-allowed'
                  }`}
                  disabled={!enabled()}
                  onClick={() => enabled() && setCompetitionFormat({ mode: m.id })}
                  title={enabled() ? m.blurb : `${m.label} — not available yet`}
                >
                  {m.label}
                  <Show when={!enabled()}>
                    <span class="ml-1 text-[9px] uppercase tracking-wide text-text-muted">soon</span>
                  </Show>
                </button>
              );
            }}
          </For>
        </div>
        <div class="text-[11px] text-text-muted px-0.5">{blurb()}</div>

        {/* Gauntlet settings */}
        <Show when={mode() === 'gauntlet'}>
          <div class="space-y-2.5 pt-1 border-t border-white/5">
            {/* Eliminate how many */}
            <div class="space-y-1">
              <span class="text-[11px] text-text-muted">Eliminate each round</span>
              <div class="flex items-center gap-2">
                <input
                  type="number"
                  min="1"
                  class={`${inputClass} w-16 flex-shrink-0`}
                  value={fmt().eliminateMode === 'percent' ? (fmt().eliminatePercent ?? 25) : (fmt().eliminateCount ?? 1)}
                  onInput={(e) => {
                    const v = Math.max(1, Number(e.currentTarget.value) || 1);
                    setCompetitionFormat(fmt().eliminateMode === 'percent' ? { eliminatePercent: v } : { eliminateCount: v });
                  }}
                />
                <div class="flex flex-1 rounded-lg overflow-hidden border border-white/10">
                  <For
                    each={
                      [
                        { id: 'count', label: 'players' },
                        { id: 'percent', label: '%' },
                      ] as const
                    }
                  >
                    {(opt) => (
                      <button
                        class={`flex-1 px-2 py-1.5 text-xs ${
                          (fmt().eliminateMode ?? 'count') === opt.id
                            ? 'bg-accent-blue text-white'
                            : 'bg-bg-tertiary text-text-secondary hover:text-text-primary'
                        }`}
                        onClick={() => setCompetitionFormat({ eliminateMode: opt.id })}
                      >
                        {opt.label}
                      </button>
                    )}
                  </For>
                </div>
              </div>
            </div>

            {/* Ranked by */}
            <div class="space-y-1">
              <span class="text-[11px] text-text-muted">Ranked by</span>
              <div class="flex rounded-lg overflow-hidden border border-white/10">
                <For each={BASES}>
                  {(b) => (
                    <button
                      class={`flex-1 px-2 py-1.5 text-xs ${
                        (fmt().basis ?? 'round') === b.id ? 'bg-accent-blue text-white' : 'bg-bg-tertiary text-text-secondary hover:text-text-primary'
                      }`}
                      onClick={() => setCompetitionFormat({ basis: b.id })}
                    >
                      {b.label}
                    </button>
                  )}
                </For>
              </div>
            </div>

            {/* Rolling window */}
            <Show when={(fmt().basis ?? 'round') !== 'round'}>
              <label class="flex items-center justify-between gap-2">
                <span class="text-[11px] text-text-muted">Window (rounds)</span>
                <input
                  type="number"
                  min="2"
                  class={`${inputClass} w-20`}
                  value={fmt().window ?? 3}
                  onInput={(e) => setCompetitionFormat({ window: Math.max(2, Number(e.currentTarget.value) || 2) })}
                />
              </label>
            </Show>

            <div class="text-[11px] text-text-muted px-0.5">{formatLabel(fmt())}</div>
          </div>
        </Show>

        {/* Tournament settings */}
        <Show when={mode() === 'tournament'}>
          <div class="space-y-2.5 pt-1 border-t border-white/5">
            <div class="space-y-1">
              <span class="text-[11px] text-text-muted">Bracket</span>
              <div class="flex rounded-lg overflow-hidden border border-white/10">
                <For
                  each={
                    [
                      { id: 'single', label: 'Single elim', on: true },
                      { id: 'double', label: 'Double elim', on: false },
                    ] as const
                  }
                >
                  {(opt) => (
                    <button
                      class={`flex-1 px-2 py-1.5 text-xs ${
                        (fmt().bracket ?? 'single') === opt.id
                          ? 'bg-accent-blue text-white'
                          : opt.on
                            ? 'bg-bg-tertiary text-text-secondary hover:text-text-primary'
                            : 'bg-bg-tertiary/40 text-text-muted cursor-not-allowed'
                      }`}
                      disabled={!opt.on}
                      onClick={() => opt.on && setCompetitionFormat({ bracket: opt.id })}
                    >
                      {opt.label}
                      {!opt.on ? ' · soon' : ''}
                    </button>
                  )}
                </For>
              </div>
            </div>
            <SeedingControl />
            <div class="text-[11px] text-text-muted px-0.5">Match winner = more points that round; loser is out.</div>
          </div>
        </Show>

        {/* Swiss settings */}
        <Show when={mode() === 'swiss'}>
          <div class="space-y-2.5 pt-1 border-t border-white/5">
            <label class="flex items-center justify-between gap-2">
              <span class="text-[11px] text-text-muted">
                Rounds <span class="opacity-60">(blank = auto)</span>
              </span>
              <input
                type="number"
                min="1"
                placeholder="auto"
                class={`${inputClass} w-20`}
                value={fmt().swissRounds ?? ''}
                onInput={(e) => {
                  const v = Number(e.currentTarget.value);
                  setCompetitionFormat({ swissRounds: v > 0 ? Math.floor(v) : undefined });
                }}
              />
            </label>
            <SeedingControl />
          </div>
        </Show>

        {/* Group settings */}
        <Show when={mode() === 'group'}>
          <div class="pt-1 border-t border-white/5 text-[11px] text-text-muted leading-relaxed">
            Each team is a group; its members play a round-robin (everyone vs every teammate). Standings show each team's internal ranking.
          </div>
        </Show>
      </div>
    </Card>
  );
}
