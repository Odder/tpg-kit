// Any two players, side by side.
//
// Two questions a bracket asks that a group stage doesn't: *where* can these
// two even meet, and how likely is it that they actually do. Both come
// straight out of the tree — there's exactly one place in the draw their
// routes cross.

import { type Accessor, createMemo, For, Show } from 'solid-js';
import { computeMatchupStats, percentileDistance } from '@tpg-kit/worldcup';
import { formatDistance } from '@tpg-kit/shell/settings';
import {
  knownEntrants,
  meetProbability,
  meetingMatch,
  powerRanks,
  sideInMatch,
} from '@tpg-kit/bracket';
import {
  Panel,
  PlayerName,
  TriBar,
  WinMap,
  fmtPct,
  fmtPP,
  fmtStrength,
  COLOR_A,
  COLOR_B,
  COLOR_DRAW,
  roundLabelOf,
  type TTViewProps,
} from './shared';

interface HeadToHeadProps extends TTViewProps {
  a: Accessor<number | null>;
  b: Accessor<number | null>;
  setA: (index: number | null) => void;
  setB: (index: number | null) => void;
  /** Set when we arrived here by clicking a specific match. */
  focusMatch: Accessor<number | null>;
  clearFocusMatch: () => void;
}

const PCTS = [10, 25, 50, 75, 90];

export function HeadToHeadTab(props: HeadToHeadProps) {
  // Default to the two title favourites — the matchup everybody wants first.
  const favourites = createMemo(() => {
    const f = props.forecast();
    const b = props.bracket();
    if (!f || !b) return [];
    return b.participants
      .map((_, i) => ({ index: i, p: f.champion[i] }))
      .sort((x, y) => y.p - x.p);
  });

  const indexA = createMemo(() => props.a() ?? favourites()[0]?.index ?? null);
  const indexB = createMemo(() => {
    if (props.b() !== null) return props.b();
    return favourites().find(f => f.index !== indexA())?.index ?? null;
  });

  const rowA = createMemo(() => (indexA() !== null ? (props.rows()[indexA()!] ?? null) : null));
  const rowB = createMemo(() => (indexB() !== null ? (props.rows()[indexB()!] ?? null) : null));

  const stats = createMemo(() => {
    const seedCount = props.seeds().length;
    if (indexA() === null || indexB() === null || seedCount === 0) return null;
    return computeMatchupStats(rowA(), rowB(), seedCount);
  });

  const meeting = createMemo(() => {
    const b = props.bracket();
    const f = props.forecast();
    const ia = indexA();
    const ib = indexB();
    // A fixture already says where they meet — no need to say it twice.
    if (props.focusMatch() !== null) return null;
    if (!b || !f || ia === null || ib === null || ia === ib) return null;
    const match = meetingMatch(b, b.participants[ia].id, b.participants[ib].id);
    if (!match) return null;
    return {
      match,
      label: roundLabelOf(b, match),
      p: meetProbability(f, match, ia, ib),
    };
  });

  const ranks = createMemo(() => {
    const s = props.strength();
    return s ? powerRanks(s) : null;
  });

  /** The match we came in on, if any — this is what turns a comparison into a fixture. */
  const fixture = createMemo(() => {
    const b = props.bracket();
    const id = props.focusMatch();
    const match = id !== null ? b?.matchById.get(id) : undefined;
    if (!b || !match) return null;
    const known = knownEntrants(b, match);
    const lev = props.leverage().find(l => l.matchId === match.id) ?? null;
    const winnerIndex =
      match.winnerId !== null ? (b.indexById.get(match.winnerId) ?? null) : null;
    return {
      match,
      label: roundLabelOf(b, match),
      /** Both players confirmed — otherwise we're previewing a possible fixture. */
      settled: known[0] !== null && known[1] !== null,
      winnerIndex,
      swing: lev?.swing ?? null,
      /** What winning does to each side's title odds. */
      championIf: lev?.championIf ?? null,
      /** Chance this exact pairing happens at all. */
      chance: (() => {
        const f = props.forecast();
        const ia = indexA();
        const ib = indexB();
        if (!f || ia === null || ib === null) return null;
        return meetProbability(f, match, ia, ib);
      })(),
    };
  });

  /**
   * What each of them walks into by winning: the next match, who's most likely
   * to be standing there, and their odds against them. In a knockout that's a
   * far more useful "what's at stake" than a title percentage that rounds to
   * nothing for anyone outside the top ten.
   */
  const nextUp = createMemo(() => {
    const b = props.bracket();
    const f = props.forecast();
    const w = props.winProb();
    const fx = fixture();
    if (!b || !f || !w || !fx) return null;
    const size = b.participants.length;
    const parent = b.parentOf.get(fx.match.id);

    return ([
      { index: indexA(), color: COLOR_A, side: 0 as const },
      { index: indexB(), color: COLOR_B, side: 1 as const },
    ])
      .filter((s): s is { index: number; color: string; side: 0 | 1 } => s.index !== null)
      .map(s => {
        const next = parent !== undefined ? b.matchById.get(parent) : undefined;
        const sides = next ? f.arrive.get(next.id) : undefined;
        const mine = next ? sideInMatch(b, b.participants[s.index].id, next.id) : null;
        let opponent: { index: number; p: number } | null = null;
        if (sides && mine !== null) {
          const theirs = sides[mine === 0 ? 1 : 0];
          let best = -1;
          for (let i = 0; i < theirs.length; i++) if (best < 0 || theirs[i] > theirs[best]) best = i;
          if (best >= 0 && theirs[best] > 0) opponent = { index: best, p: theirs[best] };
        }
        return {
          ...s,
          nextLabel: next ? roundLabelOf(b, next) : '',
          opponent,
          nextOdds: opponent ? w[s.index * size + opponent.index] : 0,
          championIf: fx.championIf ? fx.championIf[s.side][s.index] : null,
        };
      });
  });

  const percentiles = (row: Float64Array | null) =>
    row ? PCTS.map(p => percentileDistance(row, p)) : null;

  const playerSelect = (
    value: Accessor<number | null>,
    onChange: (index: number) => void,
    color: string,
  ) => (
    <select
      onChange={e => onChange(Number(e.currentTarget.value))}
      class="bg-bg-primary border border-white/10 rounded-lg px-2.5 py-1.5 text-sm
             focus:outline-none focus:border-accent-blue/50 w-full"
      style={{ color }}
    >
      {/* The bracket is read again from Challonge, with new objects for the same players: an option is kept by its player. */}
      <For each={props.bracket()?.participants ?? []} keyed={p => p.id}>
        {(p, i) => {
          // Each option's own "am I the pick": a new pick writes the two options it touches, where every
          // option wrote its unchanged state again, over whichever one the browser had fallen back to.
          const picked = createMemo(() => i() === value());
          return (
            <option value={i()} selected={picked()}>
              {p().seed}. {p().name}
            </option>
          );
        }}
      </For>
    </select>
  );

  /** One row of the compare table. */
  const compareRow = (
    label: string,
    render: (index: number) => string,
    title?: string,
  ) => (
    <tr>
      <td class="py-1.5 text-right font-mono tabular-nums" style={{ color: COLOR_A }}>
        {indexA() !== null ? render(indexA()!) : '—'}
      </td>
      <td class="py-1.5 px-3 text-center text-[10px] uppercase tracking-wider text-text-muted" title={title}>
        {label}
      </td>
      <td class="py-1.5 text-left font-mono tabular-nums" style={{ color: COLOR_B }}>
        {indexB() !== null ? render(indexB()!) : '—'}
      </td>
    </tr>
  );

  return (
    <div class="space-y-4">
      {/* Fixture header — only when we got here by opening an actual match. */}
      <Show when={fixture()}>
        {fx => (
          <div class="wc-reveal tt-box tt-box-final px-4 py-3 flex flex-wrap items-center justify-between gap-3">
            <div class="min-w-0">
              <div class="text-[10px] uppercase tracking-[0.2em] text-text-muted">
                {fx().label} · match {fx().match.label}
                <Show when={!fx().settled}>
                  {' '}· possible fixture
                </Show>
              </div>
              <div class="text-sm text-text-primary mt-0.5 flex items-center gap-2 flex-wrap">
                <Show
                  when={fx().settled}
                  fallback={
                    <span class="text-text-secondary">
                      Most likely pairing — {fx().chance !== null ? fmtPct(fx().chance!) : '—'} it
                      actually happens
                    </span>
                  }
                >
                  <Show
                    when={fx().winnerIndex !== null}
                    fallback={<span class="text-accent-green">Ready to play</span>}
                  >
                    <span class="text-text-secondary">
                      Won by{' '}
                      <PlayerName
                        bracket={props.bracket()}
                        index={fx().winnerIndex!}
                        nav={props.nav}
                        seed={false}
                        class="text-accent-green font-semibold"
                      />
                    </span>
                  </Show>
                </Show>
                <Show when={fx().swing !== null}>
                  <span class="text-[11px] text-text-muted">
                    · moves the title race by{' '}
                    <span class="font-mono text-accent-blue">{fmtPP(fx().swing!)}</span>
                  </span>
                </Show>
              </div>
            </div>
            <button
              class="text-[11px] text-text-muted hover:text-text-primary underline shrink-0"
              onClick={() => props.clearFocusMatch()}
            >
              compare anyone instead
            </button>
          </div>
        )}
      </Show>

      <Panel
        title={fixture() ? 'The matchup' : 'Head to head'}
        delay={0}
        info="Exact odds for a single match: every possible target on land is scored for both players, and the closer pin takes it. Nothing is simulated — this is the whole distribution, counted."
      >
        <Show
          when={(props.bracket()?.participants.length ?? 0) > 0}
          fallback={<p class="text-sm text-text-muted">Waiting for the bracket…</p>}
        >
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-4">
            {playerSelect(indexA, props.setA, COLOR_A)}
            {playerSelect(indexB, props.setB, COLOR_B)}
          </div>

          <Show when={stats()} fallback={<p class="text-sm text-text-muted">Pick two players.</p>}>
            <div class="flex items-baseline justify-between text-sm mb-1.5 gap-2">
              <span class="font-semibold min-w-0" style={{ color: COLOR_A }}>
                <PlayerName bracket={props.bracket()} index={indexA()!} nav={props.nav} seed={false} />{' '}
                <span class="font-mono">{fmtPct(stats()!.win)}</span>
              </span>
              <Show when={stats()!.draw >= 0.0005}>
                <span class="text-xs font-mono shrink-0" style={{ color: COLOR_DRAW }}>
                  dead heat {fmtPct(stats()!.draw)}
                </span>
              </Show>
              <span class="font-semibold text-right min-w-0" style={{ color: COLOR_B }}>
                <span class="font-mono">{fmtPct(stats()!.loss)}</span>{' '}
                <PlayerName bracket={props.bracket()} index={indexB()!} nav={props.nav} seed={false} />
              </span>
            </div>
            <TriBar win={stats()!.win} draw={stats()!.draw} loss={stats()!.loss} class="h-3" />

            {/* What the winner walks into — the real stake in a knockout match. */}
            <Show when={fixture() && nextUp()}>
              <div class="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-3">
                <For each={nextUp()!}>
                  {side => (
                    <div class="tt-box p-2.5">
                      <div class="text-[10px] text-text-muted uppercase tracking-wider">
                        If{' '}
                        <span style={{ color: side.color }}>
                          {props.bracket()!.participants[side.index].name}
                        </span>{' '}
                        wins
                      </div>
                      <Show
                        when={side.opponent !== null}
                        fallback={
                          <div class="text-sm mt-0.5" style={{ color: side.color }}>
                            They lift the trophy.
                          </div>
                        }
                      >
                        <div class="text-xs text-text-secondary mt-1 flex items-center gap-1.5 flex-wrap">
                          <span class="text-text-muted">{side.nextLabel} vs</span>
                          <PlayerName
                            bracket={props.bracket()}
                            index={side.opponent!.index}
                            nav={props.nav}
                            class="text-text-primary"
                          />
                          <Show when={side.opponent!.p < 0.995}>
                            <span class="text-[10px] text-text-muted font-mono">
                              {fmtPct(side.opponent!.p)} likely
                            </span>
                          </Show>
                        </div>
                        <div class="text-[11px] font-mono mt-1" style={{ color: side.color }}>
                          {fmtPct(side.nextOdds)}
                          <span class="text-text-muted"> to win that one</span>
                        </div>
                      </Show>
                      <Show when={side.championIf !== null && side.championIf! >= 0.001}>
                        <div class="text-[10px] text-text-muted mt-1">
                          Title odds{' '}
                          {fmtPct(props.forecast()!.champion[side.index])} →{' '}
                          <span class="text-text-secondary">{fmtPct(side.championIf!)}</span>
                        </div>
                      </Show>
                    </div>
                  )}
                </For>
              </div>
            </Show>

            {/* Where the bracket lets them meet — only worth saying when we
                aren't already looking at a specific fixture. */}
            <Show when={meeting()}>
              {m => (
                <div class="mt-4 flex flex-wrap items-center gap-2 text-xs text-text-secondary">
                  <span class="wc-chip">
                    They can only meet in the <span class="text-text-primary">{m().label}</span>
                    {' '}(match {m().match.label})
                  </span>
                  <span class="wc-chip">
                    Chance they actually do:{' '}
                    <span class="text-accent-blue font-mono">{fmtPct(m().p)}</span>
                  </span>
                  <button
                    class="text-[11px] text-text-muted hover:text-text-primary underline"
                    onClick={() => props.nav.toMatch(m().match.id)}
                  >
                    open that match
                  </button>
                </div>
              )}
            </Show>

            {/* The two players, line by line */}
            <div class="mt-4 overflow-x-auto">
              <table class="w-full text-xs border-collapse">
                <tbody class="divide-y divide-white/5">
                  {compareRow('Seed', i => String(props.bracket()!.participants[i].seed), 'Official seed')}
                  {compareRow(
                    'Power rank',
                    i => (ranks() ? `#${ranks()![i]}` : '—'),
                    'Where the coverage model would have seeded them',
                  )}
                  {compareRow(
                    'Rating',
                    i => (props.strength() ? fmtStrength(props.strength()![i]) : '—'),
                    'Expected score against the whole field, 0–100',
                  )}
                  {compareRow(
                    'Title odds',
                    i => (props.forecast() ? fmtPct(props.forecast()!.champion[i]) : '—'),
                  )}
                  {compareRow(
                    'Expected wins',
                    i => (props.forecast() ? props.forecast()!.expWins[i].toFixed(2) : '—'),
                    'How many matches they win on average',
                  )}
                  {compareRow(
                    'Pins on file',
                    i => {
                      const m = props.roster().get(props.bracket()!.participants[i].name);
                      return m?.sourceId ? m.pointCount.toLocaleString('en-US') : 'none';
                    },
                    'How much tracker coverage the model has for them',
                  )}
                </tbody>
              </table>
            </div>

          </Show>
        </Show>
      </Panel>

      <Show when={stats()}>
        <Panel
          title="How close each of them lands"
          delay={40}
          info="Each player's own distribution of closest-pin distances over the target pool. p50 is their median shot at a random target; p90 is a bad day."
        >
          <div class="overflow-x-auto">
              <table class="w-full text-xs border-collapse">
                <thead>
                  <tr class="text-[10px] text-text-muted uppercase tracking-wider border-b border-white/10">
                    <th class="py-1.5 text-left">Distance to a random target</th>
                    <For each={PCTS}>{p => <th class="py-1.5 text-right">p{p}</th>}</For>
                  </tr>
                </thead>
                <tbody class="divide-y divide-white/5">
                  {/* Two rows, one a side: a row is its place, and what it shows follows its side. */}
                  <For each={[
                    { index: indexA(), row: rowA(), color: COLOR_A },
                    { index: indexB(), row: rowB(), color: COLOR_B },
                  ]} keyed={false}>
                    {entry => (
                      <tr>
                        <td class="py-1.5 font-medium" style={{ color: entry().color }}>
                          <Show when={entry().index !== null}>
                            <PlayerName
                              bracket={props.bracket()}
                              index={entry().index!}
                              nav={props.nav}
                              seed={false}
                            />
                          </Show>
                        </td>
                        <Show
                          when={percentiles(entry().row)}
                          fallback={
                            <td colspan={PCTS.length} class="py-1.5 text-right text-text-muted">
                              no tracker data — loses every match the model plays
                            </td>
                          }
                        >
                          <For each={percentiles(entry().row)!}>
                            {v => (
                              <td class="py-1.5 text-right font-mono tabular-nums text-text-secondary">
                                {formatDistance(v)}
                              </td>
                            )}
                          </For>
                        </Show>
                      </tr>
                    )}
                  </For>
                </tbody>
              </table>
          </div>
        </Panel>
      </Show>

      <Show when={stats()}>
        <Panel
          title="Who wins where"
          delay={80}
          info="Every dot is one possible target, coloured by who'd get closer. The continents draw themselves — the dots are the target pool."
          headerRight={
            <div class="flex items-center gap-3 text-[10px] text-text-secondary">
              <span class="flex items-center gap-1">
                <span class="w-2 h-2 rounded-sm inline-block" style={{ background: COLOR_A }} />
                <PlayerName bracket={props.bracket()} index={indexA()!} nav={props.nav} seed={false} />
              </span>
              <span class="flex items-center gap-1">
                <span class="w-2 h-2 rounded-sm inline-block" style={{ background: COLOR_DRAW }} />
                dead heat
              </span>
              <span class="flex items-center gap-1">
                <span class="w-2 h-2 rounded-sm inline-block" style={{ background: COLOR_B }} />
                <PlayerName bracket={props.bracket()} index={indexB()!} nav={props.nav} seed={false} />
              </span>
            </div>
          }
        >
          <WinMap seeds={props.seeds} perSeed={() => stats()?.perSeed ?? null} />
        </Panel>
      </Show>
    </div>
  );
}
