import { For, Show, createMemo } from 'solid-js';
import type { Accessor } from 'solid-js';
import { computeBribeTracker } from '@tpg-kit/worldcup';
import { type WCViewProps, Panel, groupLetter, luckChip } from './shared';

interface BribesTabProps extends WCViewProps {
  /** Jump to the player explorer. */
  onPick: (name: string) => void;
  /** Who runs the cup, whom eight verdicts name: the site's World Cup config. */
  organiser: Accessor<string | undefined>;
}

/**
 * Bribe Tracker™ — Monte Carlo draw luck pooled with on-pitch form into one
 * suspicion score. Its own tab, as any serious investigative tool deserves.
 */
export function BribesTab(props: BribesTabProps) {
  const bribes = createMemo(() => {
    const a = props.analytics();
    const luck = props.drawLuck();
    if (!a || !luck) return [];
    return computeBribeTracker(a, luck, { organiser: props.organiser() });
  });

  const deltaColor = (d: number) => (d > 0.05 ? 'text-accent-green' : d < -0.05 ? 'text-accent-red' : 'text-text-muted');

  return (
    <Panel
      title="Bribe Tracker™"
      info="Two ingredients: draw luck (the group draw re-randomized thousands of times — where does the actual draw land in each player's own distribution?) and form (points banked vs model expectation, in σ, discounted at tiny sample sizes). The dial runs −100 (fortune persecutes them) to +100 (bought the whole bracket). A kind draw AND outscoring the model? The briefcase signs itself."
      headerRight={<span class="text-[10px] text-text-muted uppercase tracking-wider">100% scientific · 0% admissible in court</span>}
    >
      <Show
        when={bribes().length > 0}
        fallback={<p class="text-sm text-text-muted">Waiting for the draw lottery to finish — the suspicion engine needs its evidence.</p>}
      >
        <div class="max-h-[32rem] overflow-y-auto border border-white/5 rounded-lg">
          <table class="w-full text-xs border-collapse">
            <thead class="sticky top-0 bg-bg-secondary z-10">
              <tr class="text-[10px] text-text-muted uppercase tracking-wider border-b border-white/10">
                <th class="py-2 px-3 text-right w-8">#</th>
                <th class="py-2 px-2 text-left">Player</th>
                <th class="py-2 px-2 text-left w-10">Grp</th>
                <th class="py-2 px-2 text-right w-24" title="Where the actual draw lands in this player's own re-randomized draw distribution">
                  Draw luck
                </th>
                <th class="py-2 px-2 text-right w-20" title="Points vs model expectation, in standard deviations">
                  Form
                </th>
                <th class="py-2 px-2 text-left w-44" title="Pooled z-scores, centered: 0 = neutral, +100 = fully bought, −100 = anti-corrupt">
                  Bribe-o-meter
                </th>
                <th class="py-2 px-3 text-left">Verdict</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-white/5">
              <For each={bribes()}>
                {(b, i) => (
                  <tr
                    class={`hover:bg-white/[0.03] cursor-pointer transition-colors ${b.meter >= 50 ? 'wc-investigation' : ''}`}
                    onClick={() => props.onPick(b.name)}
                    title={b.meter >= 50 ? 'Under active investigation' : 'Open in player explorer'}
                  >
                    <td class="py-1.5 px-3 text-right font-mono text-text-muted">{i() + 1}</td>
                    <td class="py-1.5 px-2 text-text-primary font-medium truncate max-w-[150px]">{b.name}</td>
                    <td class="py-1.5 px-2 text-text-muted">{groupLetter(b.group)}</td>
                    <td class="py-1.5 px-2 text-right font-mono tabular-nums">
                      <span class={b.drawPct >= 0.85 ? 'text-accent-green' : b.drawPct <= 0.15 ? 'text-accent-red' : 'text-text-secondary'}>
                        {luckChip(b.drawPct)}
                      </span>
                    </td>
                    <td class="py-1.5 px-2 text-right font-mono tabular-nums">
                      <span class={deltaColor(b.perfZ)}>{b.played > 0 ? `${b.perfZ >= 0 ? '+' : '−'}${Math.abs(b.perfZ).toFixed(1)}σ` : '—'}</span>
                    </td>
                    <td class="py-1.5 px-2">
                      <div class="flex items-center gap-2">
                        {/* Diverging bar: corruption grows right, anti-corruption left */}
                        <div class="relative flex-1 h-1.5 rounded-full bg-bg-tertiary overflow-hidden">
                          <div class="absolute left-1/2 top-0 bottom-0 w-px bg-white/25" />
                          <div
                            class="absolute top-0 bottom-0 wc-grow"
                            style={{
                              left: b.meter >= 0 ? '50%' : `${50 - Math.abs(b.meter) / 2}%`,
                              width: `${Math.abs(b.meter) / 2}%`,
                              'transform-origin': b.meter >= 0 ? 'left center' : 'right center',
                              '--wc-delay': `${150 + i() * 12}ms`,
                              background:
                                b.meter >= 50
                                  ? 'linear-gradient(to right, #f97316, #ef4444)'
                                  : b.meter >= 25
                                    ? '#eab308'
                                    : b.meter <= -50
                                      ? '#3b82f6'
                                      : b.meter <= -25
                                        ? '#60a5fa'
                                        : '#64748b',
                            }}
                          />
                        </div>
                        <span class="w-9 text-right font-mono tabular-nums text-text-secondary">
                          {b.meter > 0 ? `+${Math.round(b.meter)}` : Math.round(b.meter)}
                        </span>
                      </div>
                    </td>
                    <td class="py-1.5 px-3 text-text-secondary italic whitespace-nowrap">{b.verdict}</td>
                  </tr>
                )}
              </For>
            </tbody>
          </table>
        </div>
        <p class="text-[10px] text-text-muted mt-2 italic">Verdicts are legally distinct from accusations.</p>
      </Show>
    </Panel>
  );
}
