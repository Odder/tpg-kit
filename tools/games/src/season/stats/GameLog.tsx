// One player's season, round by round: where they placed, how far off they
// were, whether they found it, when they posted and where the race left them.

import { createMemo, For, Show } from 'solid-js';
import { PlayerCombobox } from '@tpg-kit/widgets';
import { formatDistance } from '@tpg-kit/shell/settings';
import { ordinal } from '@tpg-kit/format';
import { finishLine, fmtHours, pct, playerByName } from '@tpg-kit/board';
import { gameLog, hotSeatRows, seasonGrid, type LogRow } from '@tpg-kit/board';
import type { SeasonFile } from '@tpg-kit/board';
import { Label, StatTile, playerOptions } from '../parts';
import { FINDER_COLOR } from '../state';
import { StatTable, type Col } from './StatTable';
import { RoundLink, Tag, type StatsLinks } from './cells';
import { RAMP } from './SeasonGrid';

const slug = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^\w]+/g, '-')
    .replace(/^-|-$/g, '') || 'player';

export function GameLog(props: {
  season: SeasonFile;
  player: string;
  links: StatsLinks & { mapPlayer: (name: string) => string };
  stem: string;
  onPlayer: (name: string) => void;
}) {
  const options = createMemo(() => playerOptions(props.season));
  const p = createMemo(() => playerByName(props.season, props.player));
  const log = createMemo(() => gameLog(props.season, props.player));
  const strip = createMemo(() => seasonGrid(props.season, 'place').find((r) => r.player.name === props.player)?.cells ?? []);
  const hot = createMemo(() => hotSeatRows(props.season).find((r) => r.player.name === props.player));
  const standout = () => p()?.status === 'alive' || p()?.place === 1 || p()?.place === 2;

  const cols: Col<LogRow>[] = [
    {
      key: 'n',
      label: 'Round',
      first: 'desc',
      pin: true,
      pinEdge: true,
      value: (r) => r.round.n,
      cell: (r) => <RoundLink n={r.round.n} label={r.round.label} links={props.links} />,
    },
    {
      key: 'where',
      label: 'Where',
      align: 'left',
      first: 'asc',
      value: (r) => r.round.label,
      cell: (r) => (
        <span class="block max-w-[16rem] truncate" title={r.round.label}>
          {r.round.label}
        </span>
      ),
    },
    {
      key: 'place',
      label: 'Place',
      first: 'asc',
      title: 'Official rank, out of the players still in',
      value: (r) => r.result.rank,
      csv: (r) => (r.result.rank == null ? '' : `${r.result.rank} of ${r.round.alive}`),
      cell: (r) =>
        r.result.rank == null ? (
          <span class="text-text-muted">left</span>
        ) : (
          <span class="whitespace-nowrap">
            <span
              class={
                r.result.rank === 1
                  ? 'font-bold text-accent-yellow'
                  : r.result.rank === r.round.alive
                    ? 'font-semibold text-red-300'
                    : 'font-semibold text-text-primary'
              }
            >
              {r.result.rank}
            </span>
            <span class="text-text-muted"> of {r.round.alive}</span>
          </span>
        ),
    },
    {
      key: 'km',
      label: 'Distance',
      csvLabel: 'Distance (km)',
      first: 'asc',
      value: (r) => (r.result.fiveK ? 0 : r.result.km),
      csv: (r) => (r.result.fiveK ? '5K' : r.result.km),
      cell: (r) =>
        r.result.fiveK ? <span class="font-bold text-accent-yellow">5K</span> : r.result.km != null ? formatDistance(r.result.km, { decimals: 0 }) : '–',
    },
    {
      key: 'found',
      label: 'Found',
      first: 'asc',
      title: 'Their place in the order the host listed finders',
      value: (r) => r.result.found || null,
      cell: (r) => (r.result.found ? <Tag kind="found">{ordinal(r.result.found)}</Tag> : ''),
    },
    {
      key: 'closer',
      label: 'Closest photo they had',
      csvLabel: 'Closest photo they had (km)',
      first: 'asc',
      title: 'Shown when they played a different photo: the closest one they had posted by the close',
      value: (r) => r.closerKm,
      cell: (r) =>
        r.closerKm != null ? <span class="text-yellow-200">{formatDistance(r.closerKm, { decimals: 0 })}</span> : <span class="text-text-muted">·</span>,
    },
    {
      key: 'posted',
      label: 'Posted before close',
      first: 'asc',
      value: (r) => r.beforeClose,
      cell: (r) => <span class="text-text-secondary">{r.beforeClose != null ? fmtHours(r.beforeClose) : '–'}</span>,
    },
    {
      key: 'avg',
      label: '3-round avg',
      first: 'asc',
      title: 'Their average placement over this round and the two before it, the number the cut used',
      value: (r) => r.avg,
      cell: (r) => (r.avg != null ? r.avg.toFixed(2) : '–'),
    },
    {
      key: 'after',
      label: 'After the round',
      align: 'left',
      noSort: true,
      value: (r) => [r.result.fiveK && '5K', r.pole && 'Pole', r.hotSeat && 'Hot seat', r.out && 'Out', r.result.own && 'Own photo'].filter(Boolean).join('; '),
      cell: (r) => (
        <span class="inline-flex flex-wrap gap-1">
          <Show when={r.result.fiveK}>
            <Tag kind="fivek">5K</Tag>
          </Show>
          <Show when={r.pole}>
            <Tag kind="pole">Pole</Tag>
          </Show>
          <Show when={r.hotSeat}>
            <Tag kind="hot">Hot seat</Tag>
          </Show>
          <Show when={r.out}>
            <Tag kind="out">{r.result.left ? 'Left the game' : 'Out'}</Tag>
          </Show>
          <Show when={r.result.own}>
            <Tag kind="muted">Own photo</Tag>
          </Show>
        </span>
      ),
    },
  ];

  return (
    <div class="space-y-5">
      <div class="flex flex-wrap items-end justify-between gap-4">
        <div class="space-y-2 min-w-0 w-full sm:w-80">
          <Label>Game log</Label>
          <PlayerCombobox options={options()} value={props.player} onChange={props.onPlayer} large ariaLabel="Pick a player" />
          <p class={`text-sm ${standout() ? 'text-accent-yellow' : 'text-text-secondary'}`}>{p() ? finishLine(props.season, p()!) : ''}</p>
        </div>
        <a
          href={props.links.mapPlayer(props.player)}
          class="inline-flex items-center gap-2 h-9 px-3.5 rounded-lg border border-white/10 text-sm text-text-primary hover:border-accent-yellow/40 hover:bg-accent-yellow/10"
        >
          <svg class="w-4 h-4" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24" aria-hidden="true">
            <path stroke-linecap="round" stroke-linejoin="round" d="M9 20l-5-2V4l5 2m0 14l6-2m-6 2V6m6 12l5 2V6l-5-2m0 14V4m0 0L9 6" />
          </svg>
          Follow on the map
        </a>
      </div>

      <Show when={p()}>
        {(x) => (
          <>
            <div class="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
              <StatTile label="Final place" value={x().place ? ordinal(x().place!) : '–'} note={`of ${props.season.players.length}`} />
              <StatTile label="Finds" value={x().finds} note={x().finder ? `${pct(x().finder!.rate)} of rounds` : undefined} />
              <StatTile label="Rounds won" value={x().wins} />
              <StatTile
                label="Hot seats"
                value={x().hotSeats}
                note={hot() ? (hot()!.gotAway === hot()!.seats ? 'got away each time' : `got away ${hot()!.gotAway}`) : undefined}
              />
              <StatTile label="Mean rank" value={x().meanRank?.toFixed(2) ?? '–'} note={x().medianRank != null ? `median ${x().medianRank}` : undefined} />
              <StatTile
                label="Posted"
                value={x().timing ? fmtHours(x().timing!.hoursBeforeClose) : '–'}
                note={x().timing ? 'before close, typically' : undefined}
              />
            </div>

            <div class="space-y-1.5">
              <Label>Round 1 → {props.season.rounds.length}, placement</Label>
              <div class="overflow-x-auto pb-1">
                <div class="flex gap-[2px] font-mono tabular-nums">
                  <For each={strip()}>
                    {(c) => {
                      const step = c.level != null ? RAMP[c.level] : null;
                      return (
                        <span
                          class="relative flex-1 min-w-[17px] max-w-[24px] aspect-square flex items-center justify-center rounded-[3px] text-[9px] font-medium"
                          style={
                            c.fiveK
                              ? { background: FINDER_COLOR, color: '#1a1406', 'font-weight': 700, 'font-size': '8px' }
                              : c.played
                                ? { background: step!.bg, color: step!.fg, ...(c.out ? { 'box-shadow': 'inset 0 0 0 2px #ef4444' } : {}) }
                                : { background: 'rgba(255,255,255,0.03)' }
                          }
                          title={c.played ? `R${c.n}: ${c.text}` : `R${c.n}: not in it`}
                        >
                          {c.text}
                          <Show when={c.found && !c.fiveK}>
                            <span
                              class="absolute top-[2px] right-[2px] w-[5px] h-[5px] rounded-full"
                              style={{ background: FINDER_COLOR, 'box-shadow': '0 0 0 1px #0f0f1a' }}
                              aria-hidden="true"
                            />
                          </Show>
                        </span>
                      );
                    }}
                  </For>
                </div>
              </div>
            </div>

            <StatTable
              id="log"
              title="Round by round"
              cols={cols}
              rows={log()}
              sort={{ key: 'n', dir: 'desc' }}
              csvName={`${props.stem}-${slug(props.player)}-game-log`}
            />
          </>
        )}
      </Show>
    </div>
  );
}
