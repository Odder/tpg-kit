// Overview — the landing tab. A mode-aware scoreboard (Standard league table or
// Gauntlet survival ladder) beside a hero map of the latest round.

import { createMemo, createSignal, For, Show } from 'solid-js';
import { isTargetOnly, rowKey, type LeaderboardSnapshot, type SnapshotRow } from '@tpg-kit/board';
import { analyseRoundUrl, openRoundUrl, predictRoundUrl, canPredict, type AnalyseLinkOptions } from '@tpg-kit/board';
import { rosterText } from '@tpg-kit/board';
import { copyToClipboard } from '@tpg-kit/browser';
import { FlagName } from '@tpg-kit/ui';
import { toolLinkOptions } from '@tpg-kit/shell';
import { SectionLabel, PointChip, RankBadge, FiveKBadge, TargetsKmlButton, DiscordJoinLink, ScoreAsMark, UnverifiedMark, medal } from './parts';
import { BreakdownTrigger } from './ScoreBreakdown';
import { breakdownFor, seasonBreakdown } from '@tpg-kit/board';
import { BOARD_SCORING } from '../scoring-options';
import { isDistanceOnly, roundSummary } from '@tpg-kit/board';
import { Confetti } from './Confetti';
import {
  fmtPts,
  is5K,
  latestRound,
  fieldStandings,
  gauntletLive,
  survivalOf,
  playerHistory,
  ladderPlaces,
  survivalLabel,
  TARGET_ONLY_NOTE,
  type Survival,
} from '@tpg-kit/board';
import { distanceUnit } from '@tpg-kit/shell/settings';
import { fmtDist } from '../distances';

/** Where the round links open: the analysisLinks flag (the shell's), from this site's origin. */
const linkOptions = (): AnalyseLinkOptions => ({ ...toolLinkOptions(), origin: window.location.origin });

export function OverviewTab(props: {
  snapshot: LeaderboardSnapshot;
  onSelectTab: (id: string) => void;
  onPlayerClick: (key: string) => void;
  onRoundClick: (index: number) => void;
}) {
  const st = createMemo(() => fieldStandings(props.snapshot));
  // Which standings row is unfolded into its per-round record (one at a time).
  const [expanded, setExpanded] = createSignal<string | null>(null);
  const toggle = (key: string) => setExpanded((k) => (k === key ? null : key));
  const round = createMemo(() => latestRound(props.snapshot));
  const isGauntlet = () => st()?.kind === 'gauntlet';
  // Golf scoring (the "lower wins" toggle): the smallest total ranks #1, so the
  // standings bar inverts (lowest = fullest).
  const lowerBetter = () => props.snapshot.lowerWins;
  // Best→worst extent of cumulative totals, for the inverted (lower-fuller) bar.
  const totalExtent = createMemo(() => {
    const ts = (st()?.rows ?? []).map((r) => r.total);
    return ts.length ? { best: Math.min(...ts), worst: Math.max(...ts) } : { best: 0, worst: 1 };
  });
  const live = createMemo(() => {
    const s = st();
    return s ? gauntletLive(props.snapshot, s) : null;
  });
  // Gauntlet cares ONLY about the live round — under elimination a cumulative
  // total is meaningless. Each competitor's place AND distance come from the
  // latest round alone; absent from this map = they haven't submitted it.
  const liveRow = createMemo(() => {
    const m = new Map<string, { rank: number; distanceKm: number; row: SnapshotRow }>();
    const r = latestRound(props.snapshot);
    if (r) for (const row of r.rows) m.set(rowKey(row), { rank: row.rank, distanceKm: row.distanceKm, row });
    return m;
  });

  // Display order for the survival ladder: still-in players first, ordered by
  // this round's place (so the hot seat sinks to the cut line) with no-shows
  // last; eliminated below, latest-out highest. Non-gauntlet keeps baked order.
  const ladderRows = createMemo(() => {
    const s = st();
    if (!s) return [];
    if (s.kind !== 'gauntlet') return s.rows;
    const lv = live();
    const lr = liveRow();
    return [...s.rows].sort((a, b) => {
      const aOut = survivalOf(a, lv) === 'eliminated';
      const bOut = survivalOf(b, lv) === 'eliminated';
      if (aOut !== bOut) return aOut ? 1 : -1;
      if (aOut) return (b.eliminatedRound ?? 0) - (a.eliminatedRound ?? 0);
      const byRank = (lr.get(a.key)?.rank ?? Infinity) - (lr.get(b.key)?.rank ?? Infinity);
      if (byRank !== 0) return byRank;
      // Tied rows (the no-shows): the engine's provisional cut sinks to the
      // bottom, so the hard line frames exactly who's out as it stands.
      return (lv?.provisionalCut.has(a.key) ? 1 : 0) - (lv?.provisionalCut.has(b.key) ? 1 : 0);
    });
  });
  // The ladder's numbers: this round's order, where a tie in the round shares a place.
  const places = createMemo(() => (isGauntlet() ? ladderPlaces(ladderRows(), live(), (k) => liveRow().get(k)?.rank, st()?.ties ?? 'standard') : []));

  // Two elimination lines. The soft one sits above the first player facing the
  // cut in ANY outcome — the at-risk submitters plus every no-show (if all the
  // missing entries land ahead, the cut climbs up to here). The hard one frames
  // the bottom cutCount active rows — out right now if no more entries land.
  // Once everyone has submitted the two coincide and only the hard line shows.
  const softCutIndex = createMemo(() =>
    isGauntlet()
      ? ladderRows().findIndex((r) => {
          const s = survivalOf(r, live());
          return s === 'at-risk' || s === 'not-submitted';
        })
      : -1,
  );
  const hardCutIndex = createMemo(() => {
    const lv = live();
    if (!isGauntlet() || !lv || lv.cutCount === 0) return -1;
    const activeCount = ladderRows().filter((r) => survivalOf(r, lv) !== 'eliminated').length;
    return activeCount - lv.cutCount;
  });

  // Closeness extent for the gauntlet bar — over this round's submitters only.
  const distExtent = createMemo(() => {
    const ds = [...liveRow().values()].map((v) => v.distanceKm);
    return ds.length ? { best: Math.min(...ds), worst: Math.max(...ds) } : { best: 0, worst: 1 };
  });

  // "Copy names": the players still in on a gauntlet (what the headline counts),
  // everyone otherwise — one per line, so it pastes into the tools' players box.
  const [copiedNames, setCopiedNames] = createSignal(false);
  async function copyNames() {
    const rows = isGauntlet() ? ladderRows().filter((r) => survivalOf(r, live()) !== 'eliminated') : ladderRows();
    if (
      await copyToClipboard(
        rosterText(
          props.snapshot,
          rows.map((r) => r.key),
        ),
      )
    ) {
      setCopiedNames(true);
      setTimeout(() => setCopiedNames(false), 1500);
    }
  }

  // A concluded board leads with the podium (top 3 in final order — ladderRows
  // already puts a gauntlet's survivor first and the last-eliminated next).
  const finale = createMemo(() => (props.snapshot.status === 'final' ? ladderRows().slice(0, 3) : []));
  // The confetti cannons anchor to the podium's on-screen box.
  let podiumEl: HTMLDivElement | undefined;

  return (
    <>
      <Show when={finale().length > 0}>
        <FinalePodium ref={(el) => (podiumEl = el)} rows={finale()} gauntlet={isGauntlet()} onPlayerClick={props.onPlayerClick} />
        <Confetti fireKey={props.snapshot.generatedAt} anchor={() => podiumEl} />
      </Show>
      <div class="grid grid-cols-1 lg:grid-cols-[1.55fr_1fr] gap-4 lb-reveal" style={{ '--lb-delay': '140ms' }}>
        {/* ── Scoreboard ── */}
        <div class="lb-panel p-4 md:p-5">
          <Show when={st()} fallback={<UnsupportedFormat label={props.snapshot.format.label} />}>
            {(s) => (
              <>
                <div class="flex items-center justify-between mb-3">
                  <SectionLabel>{isGauntlet() ? 'Survival ladder' : 'Overall standings'}</SectionLabel>
                  <div class="flex items-center gap-3">
                    <SectionLabel class="lb-label-soft">
                      {isGauntlet()
                        ? `${s().rows.filter((r) => survivalOf(r, live()) !== 'eliminated').length} standing${round() && isTargetOnly(round()!) ? '' : ' · closest this round'}`
                        : `${s().rows.length} players · ${props.snapshot.rounds.length} rounds${lowerBetter() ? ' · low score wins' : ''}`}
                    </SectionLabel>
                    <button
                      class="lb-link"
                      title={`Copy the ${isGauntlet() ? 'remaining ' : ''}players' names, one per line, ready to paste into the tools`}
                      onClick={() => void copyNames()}
                    >
                      {copiedNames() ? 'copied' : 'copy names'}
                    </button>
                  </div>
                </div>

                <div class="space-y-1">
                  <For each={ladderRows()}>
                    {(row, i) => {
                      const status = (): Survival => survivalOf(row, live());
                      return (
                        <>
                          <Show when={isGauntlet() && i() === softCutIndex() && softCutIndex() !== hardCutIndex()}>
                            <div class="lb-cutline lb-cutline-soft">
                              <span>danger line</span>
                            </div>
                          </Show>
                          <Show when={isGauntlet() && i() === hardCutIndex()}>
                            <div class="lb-cutline">
                              <span>
                                elimination line
                                <Show when={live()}>{(lv) => <>{` · ${lv().cutCount} eliminated this round`}</>}</Show>
                              </span>
                            </div>
                          </Show>
                          <div
                            class={[
                              'lb-row lb-row-click',
                              {
                                'lb-row-out': status() === 'eliminated',
                                'lb-row-risk': status() === 'at-risk',
                                'lb-row-lead': !isGauntlet() && row.rank === 1,
                                'lb-row-open': expanded() === row.key,
                              },
                            ]}
                            onClick={() => toggle(row.key)}
                          >
                            {/* Gauntlet numbers the ladder by this round's order. */}
                            <RankBadge rank={isGauntlet() ? (places()[i()] ?? i() + 1) : row.rank} />
                            <div class="min-w-0 flex-1">
                              <FlagName class="text-sm font-semibold text-text-primary truncate block" text={row.name} />
                              <div class="lb-bar mt-1.5">
                                <div
                                  class="lb-bar-fill"
                                  style={{
                                    width: isGauntlet()
                                      ? `${distBarPct(liveRow().get(row.key)?.distanceKm, distExtent())}%`
                                      : lowerBetter()
                                        ? `${distBarPct(row.total, totalExtent())}%`
                                        : `${barPct(row.total, s().rows[0]?.total ?? 1)}%`,
                                  }}
                                />
                              </div>
                            </div>

                            {/* Gauntlet: survival tag */}
                            <Show when={isGauntlet()}>
                              <span
                                class={[
                                  'lb-tag',
                                  {
                                    'lb-tag-safe': status() === 'safe',
                                    'lb-tag-risk': status() === 'at-risk',
                                    'lb-tag-wait': status() === 'not-submitted',
                                    'lb-tag-out': status() === 'eliminated',
                                  },
                                ]}
                              >
                                {survivalLabel(props.snapshot, status())}
                              </span>
                            </Show>

                            {/* Standard leads with the cumulative points total; Gauntlet
                              with THIS round's distance — no cumulative score. A
                              player with no entry this round shows "—" (the status
                              tag already reads "not submitted" / "out"). */}
                            <Show
                              when={!isGauntlet()}
                              fallback={(() => {
                                const entry = liveRow().get(row.key);
                                if (entry)
                                  return (
                                    <div class="lb-total tabular-nums inline-flex items-center gap-1">
                                      <UnverifiedMark row={entry.row} />
                                      <ScoreAsMark row={entry.row} />
                                      {fmtDist(entry.distanceKm)}
                                    </div>
                                  );
                                return <div class="lb-total tabular-nums opacity-40">—</div>;
                              })()}
                            >
                              <BreakdownTrigger data={seasonBreakdown(props.snapshot, row.key, BOARD_SCORING)}>
                                <div class="lb-total tabular-nums">{fmtPts(row.total)}</div>
                              </BreakdownTrigger>
                            </Show>

                            <svg
                              class={['lb-caret w-3.5 h-3.5 text-text-muted shrink-0', { 'lb-caret-open': expanded() === row.key }]}
                              fill="none"
                              stroke="currentColor"
                              viewBox="0 0 24 24"
                            >
                              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 9l-7 7-7-7" />
                            </svg>
                          </div>

                          {/* Unfolded per-round record */}
                          <Show when={expanded() === row.key}>
                            <RowHistory
                              snapshot={props.snapshot}
                              playerKey={row.key}
                              gauntlet={isGauntlet()}
                              eliminatedRound={row.eliminatedRound}
                              onProfile={() => props.onPlayerClick(row.key)}
                              onRoundClick={props.onRoundClick}
                            />
                          </Show>
                        </>
                      );
                    }}
                  </For>
                </div>
              </>
            )}
          </Show>
        </div>

        {/* ── Current round + closest ── */}
        <div class="space-y-4">
          <Show when={round()}>
            {(r) => (
              <div class="lb-panel p-4">
                <div class="flex items-center justify-between mb-2">
                  <SectionLabel>
                    <span class="lb-live lb-live-sm" /> {r().name ?? `Round ${r().index}`}
                    <Show when={r().live}>
                      <span class="lb-label-soft"> · live</span>
                    </Show>
                  </SectionLabel>
                  <button class="lb-link lb-map-jump" onClick={() => props.onSelectTab('map')}>
                    view on map →
                  </button>
                </div>
                <Show when={r().targets[0]?.location}>{(loc) => <div class="text-sm text-text-primary font-medium mb-0.5">{loc()}</div>}</Show>
                <p class="text-xs text-text-muted leading-relaxed">
                  {roundSummary(r(), distanceUnit()) ||
                    (isTargetOnly(r()) ? 'The target is up. Results come when the host finishes the round.' : `${r().rows.length} submissions scored.`)}
                </p>
                <div class="flex flex-wrap items-center gap-2 mt-2.5">
                  <a class="lb-analyse inline-flex" href={analyseRoundUrl(props.snapshot, r(), linkOptions())} target="_blank" rel="noopener">
                    Analyse round ↗
                  </a>
                  <a class="lb-analyse inline-flex" href={openRoundUrl(props.snapshot, r(), linkOptions())} target="_blank" rel="noopener">
                    Open round ↗
                  </a>
                  <Show when={canPredict(props.snapshot)}>
                    <a
                      class="lb-analyse inline-flex"
                      href={predictRoundUrl(props.snapshot, r(), linkOptions())}
                      target="_blank"
                      rel="noopener"
                      title="Every player's whole dataset against this round's targets: who'd win if everyone played their best. Players load from your imported tracker."
                    >
                      Predict round ↗
                    </a>
                  </Show>
                  <TargetsKmlButton snapshot={props.snapshot} round={r()} class="inline-flex" />
                </div>
              </div>
            )}
          </Show>

          {/* Closest this round */}
          <Show when={round()}>
            {(r) => (
              <div class="lb-panel p-4">
                <SectionLabel class="mb-2.5">Closest this round</SectionLabel>
                <Show
                  when={r().rows.length > 0}
                  fallback={
                    <p class="text-xs text-text-muted italic">{isTargetOnly(r()) ? TARGET_ONLY_NOTE : 'No submissions yet — waiting on the first entry.'}</p>
                  }
                >
                  <div class="space-y-1.5">
                    <For each={r().rows.slice(0, 5)}>
                      {(row) => (
                        <div class="flex items-center gap-2.5 text-sm">
                          <span class="lb-rank lb-rank-sm">{row.rank}</span>
                          <span class="flex-1 truncate text-text-primary lb-name-link" onClick={() => props.onPlayerClick(rowKey(row))}>
                            <FlagName text={row.name} />
                          </span>
                          <UnverifiedMark row={row} />
                          <ScoreAsMark row={row} />
                          <span class="text-text-muted tabular-nums text-xs">{fmtDist(row.distanceKm)}</span>
                          <Show when={is5K(row.distanceKm, props.snapshot.fiveKMeters)}>
                            <FiveKBadge />
                          </Show>
                          <Show when={!isGauntlet() && !isDistanceOnly(r())}>
                            <PointChip value={row.points} breakdown={breakdownFor(props.snapshot, r().index, rowKey(row), BOARD_SCORING)} />
                          </Show>
                        </div>
                      )}
                    </For>
                  </div>
                </Show>
              </div>
            )}
          </Show>

          {/* Signup / submissions thread — secondary once a round is live, so it
            sits below the round panels. */}
          <Show when={props.snapshot.discordThreadUrl}>{(url) => <DiscordJoinLink url={url()} label="Join the thread" />}</Show>
        </div>
      </div>
    </>
  );
}

/**
 * The finale: a classic three-step podium for a concluded board — silver,
 * gold (raised), bronze. Standard boards show final points; a gauntlet shows
 * how far each of the last three made it.
 */
function FinalePodium(props: {
  ref?: (el: HTMLDivElement) => void;
  /** The top three in final order; `rank` is the place they share (ties). */
  rows: { key: string; name: string; total: number; rank: number; eliminatedRound?: number }[];
  gauntlet: boolean;
  onPlayerClick: (key: string) => void;
}) {
  // Columns are laid out by POSITION (winner in the middle); the medal and the
  // step are the PLACE, so a tie for 2nd shows two silvers on equal steps.
  // A gauntlet's podium is its survival order — position IS the place there.
  const at = (pos: number) => props.rows[pos - 1];
  const place = (pos: number) => (props.gauntlet ? pos : (at(pos)?.rank ?? pos));
  const detail = (pos: number): string => {
    const row = at(pos);
    if (!row) return '';
    if (!props.gauntlet) return `${fmtPts(row.total)} pts`;
    return pos === 1 ? 'last one standing' : row.eliminatedRound != null ? `out in round ${row.eliminatedRound}` : '';
  };

  const Column = (colProps: { pos: number }) => (
    <Show when={at(colProps.pos)}>
      {(row) => (
        <div class={['lb-finale-col', { 'lb-finale-col-1': colProps.pos === 1 }]}>
          <div class="lb-finale-medal">{medal(place(colProps.pos))}</div>
          <div
            class={[
              'lb-name-link font-bold text-text-primary truncate max-w-full text-center',
              { 'lb-finale-winner text-lg md:text-xl': place(colProps.pos) === 1, 'text-sm md:text-base': place(colProps.pos) !== 1 },
            ]}
            onClick={() => props.onPlayerClick(row().key)}
          >
            <FlagName text={row().name} />
          </div>
          <Show when={detail(colProps.pos)}>
            <div class="text-[11px] text-text-muted tabular-nums">{detail(colProps.pos)}</div>
          </Show>
          {/* A shared place stands on a step of the same height and metal. */}
          <div class={`lb-step lb-step-${place(colProps.pos)}`}>{place(colProps.pos)}</div>
        </div>
      )}
    </Show>
  );

  return (
    <div ref={props.ref} class="lb-panel lb-finale p-5 pb-0 md:px-8 lb-reveal" style={{ '--lb-delay': '60ms' }}>
      <div class="text-center mb-5">
        <SectionLabel class="justify-center">Final result</SectionLabel>
      </div>
      <div class="lb-finale-steps">
        <Column pos={2} />
        <Column pos={1} />
        <Column pos={3} />
      </div>
    </div>
  );
}

/** A standings row unfolded: the player's round-by-round record + profile link. */
function RowHistory(props: {
  snapshot: LeaderboardSnapshot;
  playerKey: string;
  gauntlet: boolean;
  eliminatedRound?: number;
  onProfile: () => void;
  onRoundClick: (index: number) => void;
}) {
  const history = createMemo(() => playerHistory(props.snapshot, props.playerKey));
  return (
    <div class="lb-expand">
      <div class="flex items-center justify-between gap-2 mb-1">
        <SectionLabel class="lb-label-soft">
          Round by round <span class="normal-case tracking-normal lb-map-jump">· tap a round to see it on the map</span>
          <Show when={props.eliminatedRound}>{(er) => <span class="text-accent-red normal-case tracking-normal">· out in round {er()}</span>}</Show>
        </SectionLabel>
        <button class="lb-link lb-player-jump" onClick={() => props.onProfile()}>
          full profile →
        </button>
      </div>
      <Show when={history().length > 0} fallback={<p class="text-xs text-text-muted italic py-1.5">No submissions yet.</p>}>
        <div class="space-y-0.5">
          <For each={history()}>
            {(h) => (
              <button class="lb-roundrow w-full flex items-center gap-2.5 text-xs py-1 px-1.5 rounded-md text-left" onClick={() => props.onRoundClick(h.index)}>
                <span class="lb-rank lb-rank-sm">{h.index}</span>
                <span class="flex-1 truncate text-text-secondary">{h.name}</span>
                {/* Fixed-width slots so rank / 5K / distance / points line up down the list. */}
                <span
                  class={[
                    'text-[11px] tabular-nums w-12 text-right shrink-0',
                    {
                      'lb-rank-1': h.rank === 1,
                      'lb-rank-2': h.rank === 2,
                      'lb-rank-3': h.rank === 3,
                      'font-bold': h.rank <= 3,
                      'text-text-muted': h.rank > 3,
                    },
                  ]}
                >
                  #{h.rank}/{h.fieldSize}
                </span>
                <span class="w-8 shrink-0 flex justify-center">
                  <Show when={is5K(h.distanceKm, props.snapshot.fiveKMeters)}>
                    <FiveKBadge />
                  </Show>
                </span>
                <span class="text-text-muted tabular-nums w-24 text-right shrink-0 inline-flex items-center justify-end gap-1">
                  <UnverifiedMark row={h} />
                  <ScoreAsMark row={h} />
                  {fmtDist(h.distanceKm)}
                </span>
                <Show when={!props.gauntlet && !h.distanceOnly}>
                  <span class="w-16 shrink-0 flex justify-end">
                    <PointChip value={h.points} breakdown={breakdownFor(props.snapshot, h.index, props.playerKey, BOARD_SCORING)} />
                  </span>
                </Show>
              </button>
            )}
          </For>
        </div>
      </Show>
    </div>
  );
}

function barPct(total: number, max: number): number {
  if (max <= 0) return 0;
  return Math.round(15 + 85 * (total / max));
}

// Distance bar: closer = fuller (lower distance is better). Best in the field
// fills the bar; worst still shows a stub so every survivor reads as "in it".
function distBarPct(d: number | undefined, ext: { best: number; worst: number }): number {
  if (d == null) return 0;
  if (ext.worst <= ext.best) return 100;
  return Math.round(15 + 85 * (1 - (d - ext.best) / (ext.worst - ext.best)));
}

function UnsupportedFormat(props: { label: string }) {
  return (
    <div class="py-10 text-center text-sm text-text-muted">
      <p class="text-text-secondary mb-1">{props.label}</p>
      <p>This format's scoreboard is coming soon.</p>
    </div>
  );
}
