import { createMemo, For, Show } from 'solid-js';
import { Switch } from '@tpg-kit/ui';
import { FlagName } from '@tpg-kit/ui';
import { formatDistance } from '@tpg-kit/shell/settings';
import { CONTINENTS, finderSpeedTable, pct } from '@tpg-kit/board';
import type { SeasonFile } from '@tpg-kit/board';
import { type ExplorerLayers, FINDER_COLOR, SUBMISSION_COLOR } from './state';
import { Finding, Section, StatTile } from './parts';

export function SeasonPanel(props: {
  season: SeasonFile;
  layers: ExplorerLayers;
  onLayers: (patch: Partial<ExplorerLayers>) => void;
  onOpenRound: (n: number) => void;
  onOpenPlayer: (name: string) => void;
}) {
  const s = () => props.season.stats;
  const speed = createMemo(() => finderSpeedTable(props.season).slice(0, 6));
  const maxSpeed = () => speed()[0]?.finder?.speed ?? 1;
  const histMax = () => Math.max(...s().finalHist);
  const continentRounds = (name: string) => s().continents.find(c => c.name === name)?.rounds ?? 0;

  return (
    <div class="space-y-5">
      <div class="grid grid-cols-2 gap-2">
        <StatTile label="Rounds" value={props.season.rounds.length} />
        <StatTile label="Players" value={props.season.players.length} />
        <StatTile label="Finds" value={s().finds} />
        <StatTile label="Nobody found" value={s().zeroFindRounds.length} note="rounds" />
      </div>

      <Section label="Where the rounds were">
        <div class="space-y-1">
          <For each={CONTINENTS}>
            {c => (
              <div class="flex items-center gap-2 text-sm">
                <span class="w-2.5 h-2.5 rounded-full shrink-0" style={{ background: c.color }} />
                <span class="flex-1 text-text-primary">{c.name}</span>
                <span class="tabular-nums text-text-secondary">{continentRounds(c.name)}</span>
              </div>
            )}
          </For>
        </div>
        <p class="text-xs text-text-secondary">
          The host's own photos were found by {pct(s().hostVsPlayerFindShare[0])} of the field on average, players' photos by {pct(s().hostVsPlayerFindShare[1])}. Click a target to open its round.
        </p>
        <Switch checked={props.layers.spots} onChange={v => props.onLayers({ spots: v })} label="Most-played spots" description={`Grey circles, sized by how many counted submissions landed within ${formatDistance(25, { decimals: 0 })}`} />
      </Section>

      <Finding label="Finders" accent title={`A finder won ${s().finderWonRound[0]} of the ${s().finderWonRound[1]} rounds that had one.`}>
        <p class="text-xs text-text-secondary">Speed from the order the host listed finders, players with five or more finds. 1.0 is an average finder.</p>
        <div class="space-y-1.5 pt-1">
          <For each={speed()}>
            {p => (
              <button type="button" class="w-full flex items-center gap-2 text-xs group" onClick={() => props.onOpenPlayer(p.name)}>
                <span class="w-28 truncate text-left text-text-primary group-hover:underline"><FlagName text={p.name} /></span>
                <span class="flex-1 h-1.5 rounded-full bg-white/[0.06]">
                  <span class="block h-1.5 rounded-full" style={{ width: `${(p.finder!.speed / maxSpeed()) * 100}%`, background: FINDER_COLOR }} />
                </span>
                <span class="w-14 text-right tabular-nums text-text-secondary">{p.finder!.speed.toFixed(2)} · {p.finds}</span>
              </button>
            )}
          </For>
        </div>
      </Finding>

      <Finding label="When people post" title="Right after the photo drops, or right before the round closes.">
        <div role="img" aria-label="Counted posts across the round, open to close: peaks at both ends" class="flex items-end gap-[2px] h-12 pt-1">
          <For each={s().finalHist}>
            {v => <span class="flex-1 rounded-t-[2px]" style={{ height: `${Math.max(4, (v / histMax()) * 100)}%`, background: SUBMISSION_COLOR }} />}
          </For>
        </div>
        <div class="flex justify-between text-[10px] text-text-secondary"><span>open</span><span>close</span></div>
        <p class="text-xs text-text-secondary">
          {pct(s().lastHourShare)} of counted posts land in the final hour. Posting later doesn't place better, even comparing each player with themselves.
        </p>
      </Finding>

      <Finding label="Copying" title="No sign of it in the thread.">
        <p class="text-xs text-text-secondary leading-relaxed">
          {s().echo.observed} counted posts sat within {formatDistance(s().echo.radiusKm, { decimals: 0 })} of an earlier post. Shared photos and each player's posting habits predict {Math.round(s().echo.expected)}. No player stands out once everyone is tested at once.
        </p>
      </Finding>

      <Finding label="Closest photo" title={`Finders play their closest known photo ${pct(s().closest.rateFound)} of the time.`}>
        <p class="text-xs text-text-secondary leading-relaxed">
          Everyone else: {pct(s().closest.rateNotFound)}, and their pick is typically only {Math.round((s().closest.medianRatioNotFound - 1) * 100)}% farther than their best.
        </p>
      </Finding>

      <Finding label="Hot seat" title={`${s().hotSeat.eliminatedNext} of ${s().hotSeat.appearances} hot-seat spots went out the next round.`} />

      <Section label="Closest without finding it">
        <div class="space-y-1">
          <For each={s().closeCalls.slice(0, 5)}>
            {c => (
              <button type="button" class="w-full flex items-center gap-2 text-sm rounded-md px-1 -mx-1 py-0.5 hover:bg-white/5" onClick={() => props.onOpenRound(c.n)}>
                <span class="flex-1 text-left text-text-primary truncate"><FlagName text={c.p} /></span>
                <span class="text-xs text-text-secondary">R{c.n}</span>
                <span class="w-16 text-right tabular-nums text-text-secondary">{formatDistance(c.km, { decimals: 0 })}</span>
              </button>
            )}
          </For>
        </div>
      </Section>

      <Show when={s().fiveKs.length}>
        <Section label="5Ks">
          <div class="space-y-1">
            <For each={s().fiveKs}>
              {f => (
                <button type="button" class="w-full flex items-center gap-2 text-sm rounded-md px-1 -mx-1 py-0.5 hover:bg-white/5" onClick={() => props.onOpenRound(f.n)}>
                  <span class="flex-1 text-left text-text-primary"><FlagName text={f.p} /></span>
                  <span class="text-xs text-text-secondary">R{f.n}</span>
                </button>
              )}
            </For>
          </div>
        </Section>
      </Show>
    </div>
  );
}
