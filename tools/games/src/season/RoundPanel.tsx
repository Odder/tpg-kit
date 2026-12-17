import { createMemo, For, Show } from 'solid-js';
import { Switch } from '@tpg-kit/ui';
import { FlagName } from '@tpg-kit/ui';
import { formatDistance } from '@tpg-kit/shell/settings';
import { ordinal } from '@tpg-kit/format';
import { eliminationRace, fmtDay, fmtHours } from '@tpg-kit/board';
import type { SeasonFile, SeasonRound } from '@tpg-kit/board';
import { type ExplorerLayers, FINDER_COLOR } from './state';
import { Label, Section } from './parts';

export function RoundPanel(props: {
  season: SeasonFile;
  round: SeasonRound;
  highlight: string | null;
  layers: ExplorerLayers;
  onLayers: (patch: Partial<ExplorerLayers>) => void;
  onHighlight: (name: string | null) => void;
  onOpenPlayer: (name: string) => void;
}) {
  const r = () => props.round;
  const total = () => props.season.rounds.length;
  /** The last round with two players left is a straight head-to-head. */
  const isFinal = () => r().alive === 2 && r().n === props.season.rounds[props.season.rounds.length - 1].n;
  const hadFiveK = () => r().results.some(x => x.fiveK);
  const race = createMemo(() => eliminationRace(props.season, r().n).slice(0, 5));
  const posted = (h: number | undefined) =>
    h != null && r().hours != null ? `${fmtHours(Math.max(0, r().hours! - h))} before close` : '';

  return (
    <div class="space-y-5">
      <div class="space-y-1">
        <Label accent={isFinal()}>{isFinal() ? 'The final · ' : ''}Round {r().n} of {total()}{r().openedAt ? ` · ${fmtDay(r().openedAt)}` : ''}</Label>
        <h2 class="text-2xl font-bold text-text-primary leading-tight">{r().label}</h2>
        <p class="text-sm text-text-secondary">
          <Show when={r().hostPhoto} fallback={<>{r().owner}'s photo</>}>{r().owner}'s photo (the host)</Show>
          <Show when={r().gapKm != null}> · {formatDistance(r().gapKm!, { decimals: 0 })} from R{r().n - 1}</Show>
          {' '}· {r().alive} players
        </p>
      </div>

      <Show when={!r().inThread}>
        <p class="text-xs text-text-secondary rounded-lg border border-white/10 p-3">
          Round 1 ran before the submissions thread existed, so it has official ranks and finders but no coordinates.
        </p>
      </Show>

      <Section label="Found it" accent>
        <Show when={r().finders.length} fallback={<p class="text-sm text-text-secondary">Nobody found this one.</p>}>
          <p class="text-xs text-text-secondary mb-2">In the order they sent it to the host. Finders are scored at 10% of their distance.</p>
          <div class="flex flex-wrap gap-1.5">
            <For each={r().finders}>
              {(name, i) => (
                <button
                  type="button"
                  onClick={() => props.onHighlight(props.highlight === name ? null : name)}
                  class={`inline-flex items-center gap-1.5 rounded-full pl-1 pr-2.5 py-1 text-xs transition-colors ${props.highlight === name ? 'bg-accent-yellow/30 text-text-primary' : 'bg-accent-yellow/10 text-yellow-100 hover:bg-accent-yellow/20'}`}
                >
                  <span class="w-[18px] h-[18px] rounded-full flex items-center justify-center text-[10px] font-bold text-gray-900" style={{ background: FINDER_COLOR }}>{i() + 1}</span>
                  <FlagName text={name} />
                </button>
              )}
            </For>
          </div>
        </Show>
      </Section>

      <div class="space-y-1.5 text-sm">
        <Show when={r().out.length}>
          <div class="flex gap-2"><span class="w-20 shrink-0 text-[11px] uppercase tracking-wider text-red-300 pt-0.5">Out</span><span class="text-text-primary">{r().out.join(', ')}</span></div>
        </Show>
        <Show when={r().hotSeat.length}>
          <div class="flex gap-2"><span class="w-20 shrink-0 text-[11px] uppercase tracking-wider text-orange-300 pt-0.5">Hot seat</span><span class="text-text-primary">{r().hotSeat.join(', ')}</span></div>
        </Show>
        <Show when={r().pole.length}>
          <div class="flex gap-2"><span class="w-20 shrink-0 text-[11px] uppercase tracking-wider text-green-300 pt-0.5">Pole</span><span class="text-text-primary">{r().pole.join(', ')}</span></div>
        </Show>
        <For each={r().results.filter(x => x.fiveK)}>
          {x => <div class="flex gap-2"><span class="w-20 shrink-0 text-[11px] uppercase tracking-wider text-accent-yellow pt-0.5">5K</span><span class="text-text-primary">{x.p}</span></div>}
        </For>
      </div>

      <Show when={r().tiebreak}>
        {tb => (
          <Section label="Tiebreak">
            <p class="text-sm text-text-secondary">
              {tb().finders.join(' and ')} tied, and played one more photo by DM: {tb().label}. {tb().out.join(', ')} went out.
            </p>
            <div class="mt-2 space-y-1 text-sm">
              <For each={[...tb().results].sort((a, b) => (a.scored ?? 0) - (b.scored ?? 0))}>
                {x => (
                  <div class="flex justify-between gap-3">
                    <span class="text-text-primary">{x.p} <span class="text-xs text-accent-yellow">{x.found ? `· ${ordinal(x.found)} to find` : ''}</span></span>
                    <span class="text-text-secondary tabular-nums">{x.km != null ? formatDistance(x.km, { decimals: 0 }) : '–'}</span>
                  </div>
                )}
              </For>
            </div>
          </Section>
        )}
      </Show>

      <Show when={r().inThread}>
        <Section label="On the map">
          <div class="grid grid-cols-1 gap-2">
            <Switch checked={props.layers.lines} onChange={v => props.onLayers({ lines: v })} label="Lines to the target" />
            <Switch checked={props.layers.best} onChange={v => props.onLayers({ best: v })} label="Closest photo they had" description="Grey: where each player's closest known photo was, when they played something else" />
            <Switch checked={props.layers.changes} onChange={v => props.onLayers({ changes: v })} label="Replaced posts" description="Earlier submissions, joined to the one that counted" />
            <Show when={r().crowd}>
              <Switch checked={props.layers.crowd} onChange={v => props.onLayers({ crowd: v })} label="The crowd's median guess" description={`${formatDistance(r().crowd!.km, { decimals: 0 })} away; closer than ${Math.round(r().crowd!.beat * 100)}% of players`} />
            </Show>
          </div>
        </Section>
      </Show>

      <Section label="Results">
        <ol class="-mx-2">
          <For each={r().results}>
            {x => (
              <li>
                <div
                  class={`flex items-center gap-2 rounded-md px-2 py-1 text-sm ${props.highlight === x.p ? 'bg-white/10' : 'hover:bg-white/5'}`}
                >
                  <span class="w-6 text-right tabular-nums text-text-secondary text-xs">{x.rank ?? '–'}</span>
                  <button
                    type="button"
                    class="flex-1 min-w-0 text-left truncate text-text-primary"
                    title={x.h != null ? `Posted ${posted(x.h)}` : undefined}
                    onClick={() => props.onHighlight(props.highlight === x.p ? null : x.p)}
                  >
                    <FlagName text={x.p} />
                  </button>
                  <Show when={x.found}>
                    <span class="shrink-0 text-[10px] font-semibold rounded px-1.5 py-0.5 bg-accent-yellow/15 text-yellow-200">found {ordinal(x.found)}</span>
                  </Show>
                  <Show when={x.own}>
                    <span class="shrink-0 text-[10px] rounded px-1.5 py-0.5 bg-white/10 text-text-secondary">own photo</span>
                  </Show>
                  <Show when={x.left}>
                    <span class="shrink-0 text-[10px] rounded px-1.5 py-0.5 bg-white/10 text-text-secondary">left</span>
                  </Show>
                  <span class="w-[4.5rem] shrink-0 text-right tabular-nums text-text-secondary text-xs">{x.fiveK ? '5K' : x.km != null ? formatDistance(x.km, { decimals: 0 }) : ''}</span>
                  <button
                    type="button"
                    aria-label={`Open ${x.p}'s season`}
                    title={`${x.p}'s season`}
                    class="shrink-0 w-7 h-7 -my-1 flex items-center justify-center rounded text-text-muted hover:text-text-primary hover:bg-white/10"
                    onClick={() => props.onOpenPlayer(x.p)}
                  >
                    <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="M9 6l6 6-6 6" /></svg>
                  </button>
                </div>
              </li>
            )}
          </For>
        </ol>
      </Section>

      <Show when={race().length && r().n > 1 && !isFinal()}>
        <Section label="Elimination race after this round">
          <p class="text-xs text-text-secondary mb-2">
            Average placement over this round and the two before it. The highest goes out
            <Show when={hadFiveK()} fallback=".">, unless they 5K'd this round: a 5K is safe.</Show>
          </p>
          <div class="space-y-1 text-sm">
            <For each={race()}>
              {row => (
                <div class="flex items-center gap-2">
                  <span class="flex-1 min-w-0 truncate text-text-primary"><FlagName text={row.name} /></span>
                  <span class="text-[11px] text-text-muted tabular-nums">{row.ranks.join(' · ')}</span>
                  <span class="w-12 text-right tabular-nums text-text-secondary">{row.avg.toFixed(2)}</span>
                </div>
              )}
            </For>
          </div>
        </Section>
      </Show>
    </div>
  );
}
