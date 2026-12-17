import { createMemo, Show } from 'solid-js';
import { PlayerCombobox } from '@tpg-kit/widgets';
import { formatDistance } from '@tpg-kit/shell/settings';
import { ordinal } from '@tpg-kit/format';
import { finderSpeedTable, finishLine, fmtHours, pct, playerByName } from '@tpg-kit/board';
import type { SeasonFile, SeasonRound } from '@tpg-kit/board';
import { Finding, Label, StatTile, playerOptions } from './parts';

export function PlayerPanel(props: {
  season: SeasonFile;
  player: string;
  round: SeasonRound;
  onPlayer: (name: string) => void;
  onOpenRound: (n: number) => void;
}) {
  const options = createMemo(() => playerOptions(props.season));
  const p = createMemo(() => playerByName(props.season, props.player));
  const speedRank = createMemo(() => {
    const t = finderSpeedTable(props.season);
    const i = t.findIndex(x => x.name === props.player);
    return i < 0 ? null : { rank: i + 1, of: t.length };
  });
  const here = createMemo(() => props.round.results.find(x => x.p === props.player));

  const statusLine = () => {
    const x = p();
    return x ? finishLine(props.season, x) : '';
  };
  const standout = () => p()?.status === 'alive' || p()?.place === 2;

  return (
    <div class="space-y-5">
      <div class="space-y-2">
        <Label>Player</Label>
        <PlayerCombobox options={options()} value={props.player} onChange={props.onPlayer} large ariaLabel="Pick a player" />
        <p class={`text-sm ${standout() ? 'text-accent-yellow' : 'text-text-secondary'}`}>{statusLine()}</p>
      </div>

      <Show when={p()}>
        {x => (
          <>
            <div class="grid grid-cols-3 gap-2">
              <StatTile label="Mean rank" value={x().meanRank?.toFixed(1) ?? '–'} />
              <StatTile label="Wins" value={x().wins} />
              <StatTile label="Best" value={x().bestRank ? ordinal(x().bestRank!) : '–'} />
              <StatTile label="Finds" value={x().finds} note={x().firstFinds ? `${x().firstFinds} first` : undefined} />
              <StatTile label="Poles" value={x().poles} />
              <StatTile label="Hot seats" value={x().hotSeats} note={x().hotSeats && x().hotSeatSurvived != null ? `${x().hotSeatSurvived} survived` : undefined} />
            </div>

            <section class="rounded-xl border border-white/10 p-3.5 space-y-1.5">
              <Label>Round {props.round.n} · {props.round.label}</Label>
              <Show
                when={here()}
                fallback={<p class="text-sm text-text-secondary">Not in this round.</p>}
              >
                {h => (
                  <>
                    <p class="text-sm text-text-primary">
                      <Show when={h().rank != null} fallback="Left the game this round.">
                        {ordinal(h().rank!)} of {props.round.alive}
                        <Show when={h().km != null}> · {formatDistance(h().km!, { decimals: 0 })}</Show>
                        <Show when={h().found}> · <span class="text-accent-yellow">found it ({ordinal(h().found)})</span></Show>
                        <Show when={h().fiveK}> · <span class="text-accent-yellow">5K</span></Show>
                      </Show>
                    </p>
                    <Show when={h().h != null && props.round.hours != null}>
                      <p class="text-xs text-text-secondary">Posted {fmtHours(Math.max(0, props.round.hours! - h().h!))} before close.</p>
                    </Show>
                    <Show when={h().bestKm != null && h().km != null && h().km! - h().bestKm! > 1}>
                      <p class="text-xs text-text-secondary">Their closest known photo was {formatDistance(h().bestKm!, { decimals: 0 })} away.</p>
                    </Show>
                  </>
                )}
              </Show>
              <button type="button" class="text-xs text-accent-yellow hover:underline" onClick={() => props.onOpenRound(props.round.n)}>
                Open round {props.round.n} →
              </button>
            </section>

            <Show when={x().finder}>
              {f => (
                <Finding label="As a finder" accent title={`Found ${x().finds} of ${x().rounds} rounds (${pct(f().rate)}).`}>
                  <p class="text-xs text-text-secondary leading-relaxed">
                    First to find it {x().firstFinds} {x().firstFinds === 1 ? 'time' : 'times'}.
                    <Show when={f().ranked >= 3}> Beat the other finders of the same round in {pct(f().h2h)} of head-to-heads.</Show>
                    <Show when={speedRank()}>{s => <> {ordinal(s().rank)} fastest of the {s().of} players with five or more finds.</>}</Show>
                  </p>
                </Finding>
              )}
            </Show>

            <Show when={x().timing}>
              {t => (
                <Finding
                  label="When they post"
                  title={t().medianFrac >= 0.9 ? 'Late, close to the deadline.' : t().medianFrac <= 0.2 ? 'Early, soon after the photo drops.' : 'Somewhere in the middle of the round.'}
                >
                  <p class="text-xs text-text-secondary leading-relaxed">
                    The counted post typically lands {fmtHours(t().hoursBeforeClose)} before close. {pct(t().lastHour)} of rounds in the final hour; a labelled resubmission in {pct(t().resub)}.
                  </p>
                </Finding>
              )}
            </Show>

            <Show when={x().closest}>
              {c => (
                <Finding label="Closest photo" title={`Played their closest known photo in ${pct(c().rate)} of rounds.`}>
                  <p class="text-xs text-text-secondary leading-relaxed">
                    <Show when={c().rateFound != null}>{pct(c().rateFound!)} in the rounds they found. </Show>Playing something else cost them {c().placesLost.toFixed(1)} places a round on average.
                    Known photos are their official TPG submissions plus everything they had posted in the thread by the round's close.
                  </p>
                </Finding>
              )}
            </Show>
          </>
        )}
      </Show>
    </div>
  );
}
