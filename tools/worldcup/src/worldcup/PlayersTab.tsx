import { type Accessor, createMemo, createSignal, For, Show } from 'solid-js';
import {
  pairOdds,
  distancePercentileOf,
  getKnockoutPath,
  matchOutcome,
  ROUND_TAGS,
  computeTerritory,
  TERRITORY_GOLD as GOLD,
  TERRITORY_CRIMSON as CRIMSON,
  type WCMatch,
} from '@tpg-kit/worldcup';
import { formatDistance } from '@tpg-kit/shell/settings';
import {
  type WCViewProps,
  Panel,
  TriBar,
  Badge,
  OutcomeBadge,
  InfoTip,
  TerritoryMap,
  fmtPct,
  fmtStrength,
  fmtDelta,
  fmtMatchDate,
  groupLetter,
  COLOR_A,
  COLOR_B,
} from './shared';

interface MatchLogEntry {
  match: WCMatch;
  opponent: string;
  /** This player's pre-match odds against this opponent. */
  odds: { win: number; draw: number; loss: number } | null;
  played: boolean;
  /** 'W' | 'D' | 'L' from this player's perspective. */
  result: 'W' | 'D' | 'L' | null;
  ownScore: number | null;
  oppScore: number | null;
  /** Where the own score landed in their coverage distribution (0 = dream). */
  dayPercentile: number | null;
  /** Pre-match chance of the result that actually happened (winner's shot). */
  outcomeProb: number | null;
}

interface PlayersTabProps extends WCViewProps {
  /** Lifted to the page so other tabs (Bribe Tracker™) can deep-link here. */
  selectedPlayer: Accessor<string>;
  onSelectPlayer: (name: string) => void;
}

/** Per-player deep dive plus the over/underperformer leaderboard. */
export function PlayersTab(props: PlayersTabProps) {
  const playersByGroup = createMemo(() => {
    const d = props.data();
    if (!d) return [];
    return [...d.groups.keys()].sort().map(g => ({ group: g, members: d.groups.get(g)! }));
  });

  // Default to the #1 power seed.
  const selected = createMemo(() => {
    if (props.selectedPlayer()) return props.selectedPlayer();
    const a = props.analytics();
    if (!a) return '';
    for (const [name, seed] of a.seedByName) {
      if (seed === 1) return name;
    }
    return a.names[0] ?? '';
  });

  const playerOdds = createMemo(
    () => props.odds()?.players.find(p => p.name === selected()) ?? null,
  );
  const performance = createMemo(
    () => props.analytics()?.performance.get(selected()) ?? null,
  );

  const matchLog = createMemo<MatchLogEntry[]>(() => {
    const d = props.data();
    const a = props.analytics();
    const name = selected();
    if (!d || !a || !name) return [];
    const row = props.rowByName().get(name) ?? null;

    return d.matches
      .filter(m => m.p1 === name || m.p2 === name)
      .map(m => {
        const isP1 = m.p1 === name;
        const opponent = isP1 ? m.p2 : m.p1;
        const odds = pairOdds(a, name, opponent);
        const played = m.s1 !== null && m.s2 !== null;
        let result: MatchLogEntry['result'] = null;
        let ownScore: number | null = null;
        let oppScore: number | null = null;
        let dayPercentile: number | null = null;
        let outcomeProb: number | null = null;

        if (played) {
          ownScore = isP1 ? m.s1! : m.s2!;
          oppScore = isP1 ? m.s2! : m.s1!;
          const outcome = matchOutcome(ownScore, oppScore);
          result = outcome === 'draw' ? 'D' : outcome === 'p1' ? 'W' : 'L';
          if (row) dayPercentile = distancePercentileOf(row, ownScore);
          if (odds) {
            // The winner's pre-match shot (a tied seed counts as half a win).
            if (result === 'W') outcomeProb = odds.win + 0.5 * odds.draw;
            else if (result === 'L') outcomeProb = odds.loss + 0.5 * odds.draw;
          }
        }

        return { match: m, opponent, odds, played, result, ownScore, oppScore, dayPercentile, outcomeProb };
      });
  });

  const record = createMemo(() => {
    const p = performance();
    return p && p.played > 0 ? `${p.wins}-${p.draws}-${p.losses}` : null;
  });

  // Projected knockout rounds — skipping any round that already has a real
  // fixture in the match log (the log shows those with full detail).
  const knockoutPath = createMemo(() => {
    const o = props.odds();
    const name = selected();
    if (!o || !name) return [];
    const realRounds = new Set(
      matchLog()
        .filter(e => e.match.round !== 'Group')
        .map(e => e.match.round),
    );
    return getKnockoutPath(o, name).filter(
      stage => stage.reach >= 0.001 && !realRounds.has(stage.round),
    );
  });

  // Absolute = raw win probability; relative = edge over the Bradley–Terry
  // expectation from the two players' strength scores ("is this a specific
  // style matchup, or just being the better player?").
  const [ladderMode, setLadderMode] = createSignal<'absolute' | 'relative'>('absolute');

  // Best and worst matchups for the selected player, with meeting odds.
  const matchups = createMemo(() => {
    const a = props.analytics();
    const o = props.odds();
    const d = props.data();
    const name = selected();
    if (!a || !d || !name) return null;
    const i = a.indexByName.get(name);
    if (i === undefined) return null;
    const n = a.names.length;
    const groupOf = new Map(d.players.map(p => [p.name, p.group]));
    const myGroup = groupOf.get(name);
    const iters = Math.max(o?.iterations ?? 0, 1);
    const clamp = (v: number) => Math.min(0.999, Math.max(0.001, v));
    const si = clamp(a.strength[i]);

    const entries = a.names
      .map((oppName, j) => {
        if (j === i) return null;
        const q = a.win[i * n + j] + 0.5 * a.draw[i * n + j];
        // Bradley–Terry: head-to-head you'd expect from the strength scores
        // alone, if matchups were purely transitive.
        const sj = clamp(a.strength[j]);
        const expected = (si * (1 - sj)) / (si * (1 - sj) + sj * (1 - si));
        const edge = q - expected;

        let meet: string;
        if (groupOf.get(oppName) === myGroup) {
          const played = d.matches.some(
            m =>
              m.round === 'Group' &&
              m.s1 !== null &&
              ((m.p1 === name && m.p2 === oppName) || (m.p1 === oppName && m.p2 === name)),
          );
          meet = played ? 'group · played' : 'group · scheduled';
        } else if (o?.opponents?.length) {
          let total = 0;
          let best = 0;
          let bestRound = '';
          for (let r = 0; r < ROUND_TAGS.length; r++) {
            const c = o.opponents[r][i * n + j];
            total += c;
            if (c > best) {
              best = c;
              bestRound = ROUND_TAGS[r];
            }
          }
          meet =
            total === 0
              ? 'paths never cross'
              : `${fmtPct(total / iters)} · ${bestRound}`;
        } else {
          meet = '—';
        }
        return { name: oppName, q, expected, edge, meet };
      })
      .filter((e): e is NonNullable<typeof e> => e !== null);

    const key = ladderMode() === 'absolute' ? ('q' as const) : ('edge' as const);
    entries.sort((x, y) => y[key] - x[key]);
    return { strongest: entries.slice(0, 8), weakest: entries.slice(-8).reverse() };
  });

  // Territory: at every land seed, where does this player rank in the field?
  const territory = createMemo(() => {
    const d = props.data();
    const name = selected();
    const rows = props.rowByName();
    const seedsArr = props.seeds();
    if (!d || !name || seedsArr.length === 0) return null;
    const myRow = rows.get(name);
    if (!myRow) return null;
    const fieldRows = d.players.map(p => rows.get(p.name) ?? null);
    return computeTerritory(myRow, fieldRows, seedsArr.length);
  });


  const deltaColor = (d: number) =>
    d > 0.05 ? 'text-accent-green' : d < -0.05 ? 'text-accent-red' : 'text-text-muted';

  const roundLabel = (m: WCMatch) =>
    m.round === 'Group' ? `Group ${groupLetter(m.group ?? '')}` : m.round;

  return (
    <div class="space-y-4">
      <Panel title="Player explorer">
        <Show
          when={playersByGroup().length > 0 && props.analytics()}
          fallback={<p class="text-sm text-text-muted">Waiting for the first forecast run…</p>}
        >
          <div class="grid grid-cols-1 lg:grid-cols-[260px_1fr] gap-4">
            {/* Picker + identity */}
            <div class="space-y-3">
              <select
                onChange={e => props.onSelectPlayer(e.currentTarget.value)}
                class="bg-bg-primary border border-white/10 rounded-lg px-2.5 py-1.5 text-sm
                       text-text-primary focus:outline-none focus:border-accent-blue/50 w-full"
              >
                <For each={playersByGroup()}>
                  {g => (
                    <optgroup label={g.group}>
                      <For each={g.members}>
                        {name => {
                          // Each option's own "am I the pick": a new pick writes the two options it touches.
                          const picked = createMemo(() => name === selected());
                          return (
                            <option value={name} selected={picked()}>
                              {name}
                            </option>
                          );
                        }}
                      </For>
                    </optgroup>
                  )}
                </For>
              </select>

              {/* Stat chips */}
              <div class="grid grid-cols-2 gap-2 text-xs">
                <StatChip
                  label="Power seed"
                  value={`#${props.analytics()!.seedByName.get(selected()) ?? '—'}`}
                />
                <StatChip
                  label="Strength"
                  value={fmtStrength(
                    props.analytics()!.strength[
                      props.analytics()!.indexByName.get(selected()) ?? 0
                    ] ?? 0,
                  )}
                />
                <StatChip label="Champion" value={playerOdds() ? fmtPct(playerOdds()!.pChampion) : '—'} />
                <StatChip label="Reach R32" value={playerOdds() ? fmtPct(playerOdds()!.pAdvance) : '—'} />
                <StatChip label="Record" value={record() ?? 'no matches yet'} />
                <Show when={performance() && performance()!.played > 0}>
                  <StatChip
                    label="Pts vs expected"
                    value={
                      <span class={deltaColor(performance()!.delta)}>
                        {performance()!.points} ({fmtDelta(performance()!.delta)})
                      </span>
                    }
                  />
                </Show>
              </div>

              <Show when={performance() && performance()!.played > 0}>
                <p class="text-[10px] text-text-muted leading-relaxed">
                  {performance()!.delta > 0.5
                    ? 'Running hot — banking more points than the coverage model expected.'
                    : performance()!.delta < -0.5
                      ? 'Running cold — the model expected more from these fixtures.'
                      : 'Tracking the model almost exactly.'}
                </p>
              </Show>

              {/* Survival funnel */}
              <Show when={playerOdds()}>
                {po => (
                  <div>
                    <div class="text-[10px] font-semibold text-text-muted uppercase tracking-wider mb-1.5">
                      Road to the title
                    </div>
                    <div class="space-y-1">
                      {/* Six stages, written anew at every pass of the forecast. A line is kept by its stage and
                          the player shown: through a pass its bar follows the odds, and for another player
                          the lines are new, so their bars come in from nothing again. */}
                      <For
                        keyed={stage => `${po().name}|${stage.label}`}
                        each={[
                          { label: 'Round of 32', p: po().pAdvance },
                          { label: 'Round of 16', p: po().pR16 },
                          { label: 'Quarterfinal', p: po().pQF },
                          { label: 'Semifinal', p: po().pSF },
                          { label: 'Final', p: po().pFinal },
                          { label: 'Champion', p: po().pChampion },
                        ]}
                      >
                        {stage => (
                          <div class="flex items-center gap-2 text-[10px]">
                            <span class="w-20 shrink-0 text-text-muted">{stage().label}</span>
                            <div class="flex-1 h-1.5 rounded-full bg-bg-tertiary overflow-hidden">
                              <div
                                class="h-full rounded-full wc-grow"
                                style={{
                                  width: `${stage().p * 100}%`,
                                  background:
                                    stage().label === 'Champion'
                                      ? 'linear-gradient(to right, #eab308, #f97316)'
                                      : COLOR_A,
                                }}
                              />
                            </div>
                            <span class="w-11 shrink-0 text-right font-mono tabular-nums text-text-secondary">
                              {fmtPct(stage().p)}
                            </span>
                          </div>
                        )}
                      </For>
                    </div>
                  </div>
                )}
              </Show>
            </div>

            {/* Match log */}
            <div>
              <div class="text-[10px] font-semibold text-text-muted uppercase tracking-wider mb-2">
                Match log &amp; schedule
              </div>
              <div class="space-y-2">
                <For each={matchLog()}>
                  {entry => (
                    <div class="bg-bg-primary/60 border border-white/5 rounded-lg px-3 py-2">
                      <div class="flex items-center gap-3 text-xs">
                        <span class="w-24 shrink-0 text-text-muted">
                          {fmtMatchDate(entry.match.date) || 'TBD'}
                        </span>
                        <span class="w-20 shrink-0">
                          <Badge color={entry.match.round === 'Group' ? 'gray' : 'blue'}>
                            {roundLabel(entry.match)}
                          </Badge>
                        </span>
                        <span class="flex-1 min-w-0 truncate text-text-primary font-medium">
                          vs{' '}
                          <span
                            class="wc-link"
                            onClick={() => props.nav.toMatchup(selected(), entry.opponent)}
                            title="Open this matchup in Head to Head"
                          >
                            {entry.opponent}
                          </span>
                          <span class="ml-1.5 text-[10px] text-text-muted font-normal">
                            seed #{props.analytics()!.seedByName.get(entry.opponent) ?? '—'}
                          </span>
                        </span>

                        <Show
                          when={entry.played}
                          fallback={
                            <Show when={entry.odds}>
                              <div class="flex items-center gap-2 w-56 shrink-0">
                                <span class="font-mono tabular-nums" style={{ color: COLOR_A }}>
                                  {fmtPct(entry.odds!.win)}
                                </span>
                                <TriBar
                                  win={entry.odds!.win}
                                  draw={entry.odds!.draw}
                                  loss={entry.odds!.loss}
                                  class="flex-1"
                                />
                                <span class="font-mono tabular-nums" style={{ color: COLOR_B }}>
                                  {fmtPct(entry.odds!.loss)}
                                </span>
                              </div>
                            </Show>
                          }
                        >
                          <div class="flex items-center gap-2 shrink-0">
                            <Show when={entry.outcomeProb !== null}>
                              <OutcomeBadge prob={entry.outcomeProb!} />
                            </Show>
                            <Show when={entry.dayPercentile !== null}>
                              <span
                                class="text-[10px] text-text-muted"
                                title="Where this result lands in their own coverage distribution — p0 is a dream target, p100 a nightmare"
                              >
                                p{Math.round(entry.dayPercentile! * 100)} day
                              </span>
                            </Show>
                            <span class="font-mono tabular-nums text-text-secondary bg-black/30 px-2 py-0.5 rounded">
                              {formatDistance(entry.ownScore!)} · {formatDistance(entry.oppScore!)}
                            </span>
                            <span
                              class={`w-5 h-5 rounded-md flex items-center justify-center font-bold text-[10px] ${
                                entry.result === 'W'
                                  ? 'bg-accent-green/20 text-accent-green'
                                  : entry.result === 'L'
                                    ? 'bg-accent-red/20 text-accent-red'
                                    : 'bg-white/10 text-text-secondary'
                              }`}
                            >
                              {entry.result}
                            </span>
                          </div>
                        </Show>
                      </div>
                    </div>
                  )}
                </For>
                <Show when={matchLog().length === 0}>
                  <p class="text-sm text-text-muted">No fixtures found for this player.</p>
                </Show>
              </div>

              {/* Projected knockout path */}
              <Show when={knockoutPath().length > 0}>
                <div class="text-[10px] font-semibold text-text-muted uppercase tracking-wider mb-2 mt-4">
                  Projected knockout path
                  <InfoTip text="Opponent odds are conditional on actually reaching that round." />
                </div>
                <div class="space-y-2">
                  <For each={knockoutPath()}>
                    {stage => (
                      <div class="bg-bg-primary/40 border border-dashed border-white/10 rounded-lg px-3 py-2">
                        <div class="flex items-center gap-3 text-xs">
                          <span class="w-24 shrink-0 font-mono tabular-nums text-text-secondary">
                            {fmtPct(stage.reach)} reach
                          </span>
                          <span class="w-20 shrink-0">
                            <Badge color="blue">{stage.round}</Badge>
                          </span>
                          <span class="flex-1 min-w-0 truncate text-text-secondary">
                            likely opponent:{' '}
                            <For each={stage.opponents.slice(0, 3)}>
                              {(o, i) => (
                                <>
                                  <Show when={i() > 0}>
                                    <span class="text-text-muted"> · </span>
                                  </Show>
                                  <span
                                    class="wc-link text-text-primary font-medium"
                                    onClick={() => props.nav.toMatchup(selected(), o.name)}
                                    title="Open this matchup in Head to Head"
                                  >
                                    {o.name}
                                  </span>
                                  <span class="text-text-muted font-mono"> {fmtPct(o.p, 0)}</span>
                                </>
                              )}
                            </For>
                          </span>
                        </div>
                      </div>
                    )}
                  </For>
                </div>
              </Show>
            </div>
          </div>
        </Show>
      </Panel>

      {/* Territory — full width */}
      <Panel
          title={`Territory — where ${selected()} wins`}
          delay={120}
          info="Every land seed colored by this player's rank across the whole field at that location: gold = top 3 on Earth, green = top quarter, blue = midfield, red = bottom quarter, deep crimson = bottom 3."
          headerRight={
            <div class="flex items-center gap-2 text-[10px] text-text-secondary">
              <span class="flex items-center gap-1">
                <span class="w-2 h-2 rounded-sm inline-block" style={{ background: GOLD }} />
                top 3
              </span>
              <span class="flex items-center gap-1">
                <span class="w-2 h-2 rounded-sm inline-block bg-accent-green" />
                top 25%
              </span>
              <span class="flex items-center gap-1">
                <span class="w-2 h-2 rounded-sm inline-block bg-accent-blue" />
                mid
              </span>
              <span class="flex items-center gap-1">
                <span class="w-2 h-2 rounded-sm inline-block bg-accent-red" />
                btm 25%
              </span>
              <span class="flex items-center gap-1">
                <span class="w-2 h-2 rounded-sm inline-block" style={{ background: CRIMSON }} />
                btm 3
              </span>
            </div>
          }
        >
          <Show
            when={territory()}
            fallback={
              <p class="text-sm text-text-muted">
                No tracker data for this player — no territory to show.
              </p>
            }
          >
            <TerritoryMap seeds={props.seeds} colors={() => territory()?.colors ?? null} />
            <p class="text-[10px] text-text-muted mt-2">
              Top-3 on{' '}
              <span class="font-mono tabular-nums text-text-secondary">
                {fmtPct(territory()!.goldenShare)}
              </span>{' '}
              of the world's land.
            </p>
          </Show>
        </Panel>

      {/* Matchup ladders */}
      <div class="grid grid-cols-1 xl:grid-cols-2 gap-4">
        <Panel
          title="Strongest against"
          delay={180}
          info="Win probability against every opponent, exact over the full seed pool. Expected is the Bradley–Terry head-to-head implied by the two strength scores alone; Edge is actual minus expected — a big positive edge means this is a specific style matchup, not just being the better player. The Relative toggle ranks by edge instead of raw win odds. Meeting odds come from the simulated bracket paths."
          headerRight={<LadderToggle mode={ladderMode} setMode={setLadderMode} />}
        >
          <Show
            when={matchups()}
            fallback={<p class="text-sm text-text-muted">Waiting for the first forecast run…</p>}
          >
            <LadderTable
              entries={matchups()!.strongest}
              mode={ladderMode()}
              selected={selected()}
              nav={props.nav}
              tone="green"
            />
          </Show>
        </Panel>

        <Panel
          title="Weakest against"
          delay={220}
          info="The opponents this player struggles with most. In Relative mode: who they underperform against compared to what the strength scores predict — the bogey opponents."
          headerRight={<LadderToggle mode={ladderMode} setMode={setLadderMode} />}
        >
          <Show
            when={matchups()}
            fallback={<p class="text-sm text-text-muted">Waiting for the first forecast run…</p>}
          >
            <LadderTable
              entries={matchups()!.weakest}
              mode={ladderMode()}
              selected={selected()}
              nav={props.nav}
              tone="red"
            />
          </Show>
        </Panel>
      </div>
    </div>
  );
}

function LadderToggle(props: {
  mode: Accessor<'absolute' | 'relative'>;
  setMode: (m: 'absolute' | 'relative') => void;
}) {
  return (
    <div class="flex gap-0.5 p-0.5 bg-bg-tertiary/50 rounded-lg">
      <For each={[{ id: 'absolute', label: 'Absolute' }, { id: 'relative', label: 'Relative' }] as const}>
        {m => (
          <button
            class={`px-2 py-0.5 rounded text-[10px] font-medium transition-all ${
              props.mode() === m.id
                ? 'bg-accent-blue text-white'
                : 'text-text-secondary hover:text-text-primary'
            }`}
            onClick={() => props.setMode(m.id)}
          >
            {m.label}
          </button>
        )}
      </For>
    </div>
  );
}

interface LadderEntry {
  name: string;
  q: number;
  expected: number;
  edge: number;
  meet: string;
}

function LadderTable(props: {
  entries: LadderEntry[];
  mode: 'absolute' | 'relative';
  selected: string;
  nav: WCViewProps['nav'];
  tone: 'green' | 'red';
}) {
  const edgeColor = (edge: number) =>
    edge > 0.005 ? 'text-accent-green' : edge < -0.005 ? 'text-accent-red' : 'text-text-muted';
  const fmtEdge = (edge: number) =>
    `${edge >= 0 ? '+' : '−'}${Math.abs(edge * 100).toFixed(1)}pp`;

  return (
    <table class="w-full text-xs border-collapse">
      <thead>
        <tr class="text-[10px] text-text-muted uppercase tracking-wider border-b border-white/10">
          <th class="py-1.5 pr-1 text-right w-6">#</th>
          <th class="py-1.5 px-2 text-left">Opponent</th>
          <th class="py-1.5 px-2 text-right w-16" title="Exact win probability over the full seed pool">
            Win
          </th>
          <th
            class="py-1.5 px-2 text-right w-16"
            title="Head-to-head implied by the two strength scores alone (Bradley–Terry)"
          >
            Exp.
          </th>
          <th
            class="py-1.5 px-2 text-right w-16"
            title="Actual minus expected, in percentage points — the style-matchup edge"
          >
            Edge
          </th>
          <th class="py-1.5 pl-2 text-left w-32" title="When these two can meet">
            When
          </th>
        </tr>
      </thead>
      <tbody class="divide-y divide-white/5">
        <For each={props.entries} keyed={(e) => e.name}>
          {(e, i) => (
            <tr class="hover:bg-white/[0.03] transition-colors">
              <td class="py-1.5 pr-1 text-right font-mono text-text-muted">{i() + 1}</td>
              <td class="py-1.5 px-2 truncate max-w-[120px]">
                <span
                  class="wc-link text-text-primary font-medium"
                  onClick={() => props.nav.toMatchup(props.selected, e().name)}
                  title="Open in Head to Head"
                >
                  {e().name}
                </span>
              </td>
              <td
                class={`py-1.5 px-2 text-right font-mono tabular-nums ${
                  props.mode === 'absolute'
                    ? props.tone === 'green'
                      ? 'text-accent-green'
                      : 'text-accent-red'
                    : 'text-text-secondary'
                }`}
              >
                {fmtPct(e().q)}
              </td>
              <td class="py-1.5 px-2 text-right font-mono tabular-nums text-text-muted">
                {fmtPct(e().expected)}
              </td>
              <td
                class={`py-1.5 px-2 text-right font-mono tabular-nums ${
                  props.mode === 'relative' ? `font-semibold ${edgeColor(e().edge)}` : edgeColor(e().edge)
                }`}
              >
                {fmtEdge(e().edge)}
              </td>
              <td class="py-1.5 pl-2 text-[10px] text-text-muted truncate">{e().meet}</td>
            </tr>
          )}
        </For>
      </tbody>
    </table>
  );
}

function StatChip(props: { label: string; value: any }) {
  return (
    <div class="bg-bg-primary/60 border border-white/5 rounded-lg px-2.5 py-1.5">
      <div class="text-[9px] text-text-muted uppercase tracking-wider">{props.label}</div>
      <div class="text-sm font-semibold text-text-primary font-mono tabular-nums">
        {props.value}
      </div>
    </div>
  );
}
