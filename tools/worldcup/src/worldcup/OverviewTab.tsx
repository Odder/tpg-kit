import type { JSX } from '@solidjs/web';
import { createMemo, createSignal, For, Show } from 'solid-js';
import {
  computeMatchupStats,
  matchOutcome,
  matchStartMs,
  pairOdds,
  type WCMatch,
} from '@tpg-kit/worldcup';
import { formatDistance } from '@tpg-kit/shell/settings';
import {
  type WCViewProps,
  Panel,
  TriBar,
  Badge,
  PlayerLink,
  SeedTag,
  fmtPct,
  fmtStrength,
  fmtDelta,
  fmtMatchDate,
  groupLetter,
  luckChip,
  COLOR_A,
  COLOR_B,
} from './shared';

/** A match's key in a list: its round and its two players (the sheet gives a match no id, and a pair meets once a round). */
const matchKey = (m: WCMatch) => `${m.round}|${m.p1}|${m.p2}`;

/** Big-picture view: favorites, group power, bubble battles, upsets, coin flips. */
export function OverviewTab(props: WCViewProps) {
  const favorites = createMemo(() => {
    const o = props.odds();
    if (!o) return [];
    return [...o.players].sort((a, b) => b.pChampion - a.pChampion).slice(0, 10);
  });

  const maxChampion = createMemo(() => favorites()[0]?.pChampion ?? 1);

  // All 17 groups ranked strongest → weakest. "Top 3" rates the strongest
  // trio so one weak member can't hide a murderers' row; "Bubble" rates the
  // 2nd + 3rd strongest — the players actually fighting over the second ticket.
  const [powerMode, setPowerMode] = createSignal<'avg' | 'top3' | 'bubble'>('avg');
  const groupPower = createMemo(() => {
    const groups = props.analytics()?.groupStrengths ?? [];
    const mode = powerMode();
    if (mode === 'avg') return groups;
    return groups
      .map(g => {
        const picked = mode === 'top3' ? g.members.slice(0, 3) : g.members.slice(1, 3);
        const avg = picked.length
          ? picked.reduce((acc, m) => acc + m.strength, 0) / picked.length
          : 0;
        return { ...g, avg };
      })
      .sort((a, b) => b.avg - a.avg);
  });
  const maxGroupAvg = createMemo(() => groupPower()[0]?.avg ?? 1);

  // Monte Carlo draw luck: the page re-randomizes the whole group draw and
  // places each player's actual draw within their own empirical distribution.
  const drawLuck = createMemo(() => {
    const entries = props.drawLuck();
    if (!entries) return null;
    const byLuck = [...entries].sort((x, y) => y.pct - x.pct);
    return {
      blessed: byLuck.slice(0, 10),
      cursed: byLuck.slice(-10).reverse(),
    };
  });

  // "Bubble battles" — hardest groups to advance from: the #2 advance odds are
  // low and #3 is right on their heels, so the second ticket is a dogfight.
  const bubbleBattles = createMemo(() => {
    const o = props.odds();
    if (!o) return [];
    const byGroup = new Map<string, { name: string; pAdvance: number }[]>();
    for (const p of o.players) {
      if (!byGroup.has(p.group)) byGroup.set(p.group, []);
      byGroup.get(p.group)!.push({ name: p.name, pAdvance: p.pAdvance });
    }
    return [...byGroup.entries()]
      .map(([group, members]) => {
        const sorted = [...members].sort((a, b) => b.pAdvance - a.pAdvance);
        const p2 = sorted[1]?.pAdvance ?? 0;
        const p3 = sorted[2]?.pAdvance ?? 0;
        return { group, members: sorted, gap: p2 - p3, p2 };
      })
      .sort((a, b) => a.gap - b.gap || a.p2 - b.p2)
      .slice(0, 3);
  });

  // Decisive results the model called wrong, biggest shock first.
  const upsets = createMemo(() => (props.analytics()?.upsets ?? []).slice(0, 6));

  // Exact odds for every unplayed fixture — feeds several cards below.
  const upcoming = createMemo(() => {
    const d = props.data();
    const rows = props.rowByName();
    const seedCount = props.seeds().length;
    if (!d || seedCount === 0) return [];
    return d.matches
      .filter(m => m.s1 === null || m.s2 === null)
      .map(m => ({
        match: m,
        stats: computeMatchupStats(rows.get(m.p1) ?? null, rows.get(m.p2) ?? null, seedCount),
      }))
      .filter(x => x.stats.draw < 1); // skip no-data vs no-data
  });

  // Upcoming matches whose win odds are closest to a coin flip.
  const coinFlips = createMemo(() =>
    [...upcoming()]
      .sort(
        (a, b) => Math.abs(a.stats.win - a.stats.loss) - Math.abs(b.stats.win - b.stats.loss),
      )
      .slice(0, 6),
  );

  // The live slate: every fixture that's under way (matches run up to 24 h)
  // or kicks off within the next 24 h. Falls back to the next scheduled date
  // when nothing is that close. The banker must be a ≥80% favorite and the
  // coin flip a 40–60% toss-up — a slate without one simply flags neither.
  const nextMatchday = createMemo(() => {
    const dated = upcoming()
      .map(x => ({ ...x, start: matchStartMs(x.match.date) ?? Infinity }))
      .filter(x => x.start < Infinity);
    if (dated.length === 0) return null;
    const now = Date.now();
    const DAY = 24 * 60 * 60 * 1000;
    let items = dated.filter(x => x.start >= now - DAY && x.start <= now + DAY);
    if (items.length === 0) {
      const first = Math.min(...dated.map(x => x.start));
      items = dated.filter(x => x.start === first);
    }
    items = [...items].sort((a, b) => a.start - b.start);
    const dates = [...new Set(items.map(x => x.match.date))];
    const fav = (x: (typeof items)[number]) => Math.max(x.stats.win, x.stats.loss);
    let banker: (typeof items)[number] | null = null;
    let flip: (typeof items)[number] | null = null;
    for (const x of items) {
      const f = fav(x);
      if (f >= 0.8 && (!banker || f > fav(banker))) banker = x;
      if (f <= 0.6 && (!flip || f < fav(flip))) flip = x;
    }
    return {
      dates,
      items,
      banker: banker?.match ?? null,
      flip: flip?.match ?? null,
    };
  });

  // The most recent matchday that has results — what just happened.
  const latestResults = createMemo(() => {
    const d = props.data();
    const a = props.analytics();
    if (!d) return null;
    const played = d.matches.filter(m => m.s1 !== null && m.s2 !== null && m.date);
    if (played.length === 0) return null;
    const ts = (s: string) => {
      const t = Date.parse(s);
      return Number.isFinite(t) ? t : -Infinity;
    };
    const date = played.reduce(
      (best, m) => (ts(m.date) > ts(best) ? m.date : best),
      played[0].date,
    );
    const items = played
      .filter(m => m.date === date)
      .map(m => {
        const outcome = matchOutcome(m.s1!, m.s2!);
        const winner = outcome === 'p2' ? m.p2 : m.p1;
        const loser = outcome === 'p2' ? m.p1 : m.p2;
        const odds = a ? pairOdds(a, winner, loser) : null;
        const winnerProb = odds ? odds.win + 0.5 * odds.draw : null;
        return { match: m, winner, loser, winnerProb, tie: outcome === 'draw' };
      });
    return { date, items };
  });

  // Who's banking more (or fewer) points than the model expected so far.
  const formCheck = createMemo(() => {
    const a = props.analytics();
    if (!a) return null;
    const withGames = [...a.performance.values()].filter(p => p.played > 0);
    if (withGames.length === 0) return null;
    const sorted = [...withGames].sort((x, y) => y.delta - x.delta);
    return {
      hot: sorted.filter(p => p.delta > 0.05).slice(0, 5),
      cold: sorted
        .filter(p => p.delta < -0.05)
        .slice(-5)
        .sort((x, y) => x.delta - y.delta),
    };
  });

  const waiting = <p class="text-sm text-text-muted">Waiting for the first forecast run…</p>;

  return (
    <div class="space-y-4">
      <div class="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Title favorites */}
        <Panel
          title="Title favorites"
          delay={60}
          info="Chance of winning the whole tournament, from the Monte Carlo forecast. The seed # is the raw-strength power ranking."
        >
          <Show when={favorites().length > 0} fallback={waiting}>
            <div class="space-y-1.5">
              <For each={favorites()}>
                {(p, i) => (
                  <div class="flex items-center gap-3 text-sm">
                    <span class="w-5 text-right font-mono text-text-muted">{i() + 1}</span>
                    <div class="flex-1 min-w-0">
                      <div class="flex items-baseline justify-between gap-2">
                        <span class="truncate text-text-primary font-medium">
                          <PlayerLink name={p.name} nav={props.nav} />
                          <Show when={props.analytics()}>
                            <span class="ml-1.5 text-[10px] text-text-muted font-normal">
                              seed #{props.analytics()!.seedByName.get(p.name)}
                            </span>
                          </Show>
                        </span>
                        <span
                          class="wc-link text-xs text-text-muted shrink-0"
                          onClick={() => props.nav.toGroup(p.group)}
                          title="Open in Groups"
                        >
                          Group {groupLetter(p.group)}
                        </span>
                      </div>
                      <div class="h-1.5 mt-1 rounded-full bg-bg-tertiary overflow-hidden">
                        <div
                          class="h-full rounded-full wc-grow"
                          style={{
                            width: `${(p.pChampion / maxChampion()) * 100}%`,
                            background:
                              i() === 0
                                ? 'linear-gradient(to right, #eab308, #f97316)'
                                : COLOR_A,
                            '--wc-delay': `${180 + i() * 55}ms`,
                          }}
                        />
                      </div>
                    </div>
                    <span class="w-14 text-right font-mono tabular-nums text-text-primary">
                      {fmtPct(p.pChampion)}
                    </span>
                  </div>
                )}
              </For>
            </div>
          </Show>
        </Panel>

        {/* Group power board */}
        <Panel
          delay={120}
          title="Group power"
          info="Strength is each player's expected score from a round-robin against the whole field, over every land seed. Average rates all four members; Top 3 ignores the weakest; Bubble rates the 2nd + 3rd strongest — the fight for the second ticket. Hover a row for the group's seeds."
          headerRight={
            <div class="flex gap-0.5 p-0.5 bg-bg-tertiary/50 rounded-lg">
              <For
                each={
                  [
                    { id: 'avg', label: 'Average' },
                    { id: 'top3', label: 'Top 3' },
                    { id: 'bubble', label: 'Bubble' },
                  ] as const
                }
              >
                {m => (
                  <button
                    class={`px-2 py-0.5 rounded text-[10px] font-medium transition-all ${
                      powerMode() === m.id
                        ? 'bg-accent-blue text-white'
                        : 'text-text-secondary hover:text-text-primary'
                    }`}
                    onClick={() => setPowerMode(m.id)}
                  >
                    {m.label}
                  </button>
                )}
              </For>
            </div>
          }
        >
          <Show when={groupPower().length > 0} fallback={waiting}>
            <div class="space-y-1">
              <For each={groupPower()}>
                {(g, i) => (
                  <div class="flex items-center gap-2 text-xs" title={g.members.map(m => `${m.name} — ${fmtStrength(m.strength)}`).join('\n')}>
                    <span class="w-4 shrink-0 text-right font-mono text-text-muted">{i() + 1}</span>
                    <span
                      class="wc-link w-5 shrink-0 font-semibold text-text-primary"
                      onClick={() => props.nav.toGroup(g.group)}
                      title={`Open ${g.group}`}
                    >
                      {groupLetter(g.group)}
                    </span>
                    <div class="flex-1 h-1.5 rounded-full bg-bg-tertiary overflow-hidden">
                      <div
                        class="h-full rounded-full wc-grow"
                        style={{
                          width: `${(g.avg / maxGroupAvg()) * 100}%`,
                          background:
                            i() === 0
                              ? 'linear-gradient(to right, #ef4444, #f97316)'
                              : i() === groupPower().length - 1
                                ? '#22c55e'
                                : COLOR_A,
                          '--wc-delay': `${200 + i() * 35}ms`,
                        }}
                      />
                    </div>
                    <span class="w-9 shrink-0 text-right font-mono tabular-nums text-text-secondary">
                      {fmtStrength(g.avg)}
                    </span>
                    <span class="w-24 shrink-0 truncate text-text-muted">
                      <Show
                        when={powerMode() === 'bubble'}
                        fallback={
                          <Show when={g.members[0]}>
                            <PlayerLink name={g.members[0].name} nav={props.nav} />
                          </Show>
                        }
                      >
                        <Show when={g.members[1]}>
                          <PlayerLink name={g.members[1].name} nav={props.nav} />
                        </Show>
                        <Show when={g.members[2]}>
                          {' · '}
                          <PlayerLink name={g.members[2].name} nav={props.nav} />
                        </Show>
                      </Show>
                    </span>
                    {/* Fixed-width badge slot so every bar shares the same track */}
                    <span class="w-14 shrink-0 text-right">
                      <Show when={i() === 0}><Badge color="red">deadliest</Badge></Show>
                      <Show when={i() === groupPower().length - 1}><Badge color="green">softest</Badge></Show>
                    </span>
                  </div>
                )}
              </For>
            </div>
          </Show>
        </Panel>
      </div>

      {/* Matches row: what just happened, what's next, what to watch */}
      <div class="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Latest results */}
        <Panel
          title="Latest results"
          delay={160}
          info="The most recent matchday's scores. An upset note means the model gave the winner less than an even chance."
          headerRight={
            <Show when={latestResults()}>
              <span class="text-[10px] text-text-muted uppercase tracking-wider">
                {fmtMatchDate(latestResults()!.date)}
              </span>
            </Show>
          }
        >
          <Show
            when={latestResults()}
            fallback={<p class="text-sm text-text-muted">No results yet — first matchday pending.</p>}
          >
            <table class="w-full text-xs border-collapse">
              <thead>
                <tr class="text-[10px] text-text-muted uppercase tracking-wider border-b border-white/10">
                  <th class="py-1.5 pr-1 text-right w-6">#</th>
                  <th class="py-1.5 px-2 text-left">Winner</th>
                  <th class="py-1.5 px-2 text-left">Defeated</th>
                  <th class="py-1.5 px-2 text-right w-32" title="Winning distance · losing distance">
                    Distances
                  </th>
                  <th class="py-1.5 pl-2 text-left w-28">Note</th>
                </tr>
              </thead>
              <tbody class="divide-y divide-white/5">
                {/* Every pass of the forecast, and every read of the results, makes these anew: a row is kept by its match. */}
                <For each={latestResults()!.items} keyed={(r) => matchKey(r.match)}>
                  {(r, i) => (
                    <tr class="hover:bg-white/[0.03] transition-colors">
                      <td class="py-1.5 pr-1 text-right font-mono text-text-muted">{i() + 1}</td>
                      <td class="py-1.5 px-2 truncate max-w-[120px]">
                        <PlayerLink name={r().winner} nav={props.nav} class="text-accent-green font-semibold" />
                        <SeedTag name={r().winner} analytics={props.analytics} />
                      </td>
                      <td class="py-1.5 px-2 truncate max-w-[120px]">
                        <PlayerLink name={r().loser} nav={props.nav} class="text-text-secondary" />
                        <SeedTag name={r().loser} analytics={props.analytics} />
                      </td>
                      <td class="py-1.5 px-2 text-right font-mono tabular-nums text-text-secondary whitespace-nowrap">
                        {formatDistance(Math.min(r().match.s1!, r().match.s2!))} ·{' '}
                        {formatDistance(Math.max(r().match.s1!, r().match.s2!))}
                      </td>
                      <td class="py-1.5 pl-2">
                        <Show
                          when={r().winnerProb !== null && r().winnerProb! < 0.5 && !r().tie}
                          fallback={<span class="text-[10px] text-text-muted">{r().tie ? 'tie' : 'as expected'}</span>}
                        >
                          {/* Read through ?? 0: the row stays, and what is under a <Show> may be asked once more as it closes. */}
                          <Badge color={(r().winnerProb ?? 0) < 0.2 ? 'red' : 'yellow'}>
                            upset · {fmtPct(r().winnerProb ?? 0)}
                          </Badge>
                        </Show>
                      </td>
                    </tr>
                  )}
                </For>
              </tbody>
            </table>
          </Show>
        </Panel>

        {/* Next matchday */}
        <Panel
          title="Next matchday"
          delay={220}
          info="Every fixture that's live or kicks off within 24 hours, with exact win odds. The banker is a ≥80% favorite; the coin flip is a 40–60% toss-up — neither shows if no match qualifies. Click a row to open it in Head to Head."
          headerRight={
            <Show when={nextMatchday()}>
              <span class="text-[10px] text-text-muted uppercase tracking-wider">
                {nextMatchday()!.dates.map(fmtMatchDate).join(' · ')}
              </span>
            </Show>
          }
        >
          <Show
            when={nextMatchday()}
            fallback={<p class="text-sm text-text-muted">No scheduled matches left to play.</p>}
          >
            <MatchTable
              items={nextMatchday()!.items}
              nav={props.nav}
              analytics={props.analytics}
              tag={m => {
                const nm = nextMatchday()!;
                if (m === nm.banker) return <Badge color="green">banker</Badge>;
                if (m === nm.flip) return <Badge color="yellow">coin flip</Badge>;
                const start = matchStartMs(m.date);
                if (start !== null && start <= Date.now()) return <Badge color="red">live</Badge>;
                if (nm.dates.length > 1)
                  return <span class="text-[10px] text-text-muted">{fmtMatchDate(m.date)}</span>;
                return null;
              }}
            />
          </Show>
        </Panel>

        {/* Closest upcoming matches */}
        <Panel
          title="Closest upcoming matches"
          delay={280}
          info="Upcoming matches with win odds nearest 50/50, anywhere on the schedule. Click a row to open it in Head to Head."
        >
          <Show
            when={coinFlips().length > 0}
            fallback={<p class="text-sm text-text-muted">No upcoming matches to call.</p>}
          >
            <MatchTable
              items={coinFlips()}
              nav={props.nav}
              analytics={props.analytics}
              tag={m => (
                <span class="text-[10px] text-text-muted">
                  {m.group ? groupLetter(m.group) : m.round} · {fmtMatchDate(m.date)}
                </span>
              )}
            />
          </Show>
        </Panel>

        {/* Upset watch */}
        <Panel
          title="Upset watch"
          delay={340}
          info="Decisive results the model called wrong, biggest shock first — Shot is the winner's pre-match chance."
        >
          <Show
            when={upsets().length > 0}
            fallback={
              <p class="text-sm text-text-muted">
                No upsets yet — once results come in, every win the model called wrong shows up
                here, biggest shock first.
              </p>
            }
          >
            <table class="w-full text-xs border-collapse">
              <thead>
                <tr class="text-[10px] text-text-muted uppercase tracking-wider border-b border-white/10">
                  <th class="py-1.5 pr-1 text-right w-6">#</th>
                  <th class="py-1.5 px-2 text-left">Winner</th>
                  <th class="py-1.5 px-2 text-left">Defeated</th>
                  <th class="py-1.5 px-2 text-right w-24">Shot</th>
                  <th class="py-1.5 pl-2 text-left w-28">Stage</th>
                </tr>
              </thead>
              <tbody class="divide-y divide-white/5">
                <For each={upsets()}>
                  {(u, i) => (
                    <tr class="hover:bg-white/[0.03] transition-colors">
                      <td class="py-1.5 pr-1 text-right font-mono text-text-muted">{i() + 1}</td>
                      <td class="py-1.5 px-2 truncate max-w-[120px]">
                        <PlayerLink name={u.winner} nav={props.nav} class="text-accent-green font-semibold" />
                        <SeedTag name={u.winner} analytics={props.analytics} />
                      </td>
                      <td class="py-1.5 px-2 truncate max-w-[120px]">
                        <PlayerLink name={u.loser} nav={props.nav} class="text-text-secondary" />
                        <SeedTag name={u.loser} analytics={props.analytics} />
                      </td>
                      <td class="py-1.5 px-2 text-right">
                        <Badge color={u.winnerProb < 0.2 ? 'red' : 'yellow'}>
                          {fmtPct(u.winnerProb)}
                        </Badge>
                      </td>
                      <td class="py-1.5 pl-2 text-[10px] text-text-muted">
                        {u.match.round === 'Group'
                          ? `Group ${groupLetter(u.match.group ?? '')}`
                          : u.match.round}{' '}
                        · {fmtMatchDate(u.match.date)}
                      </td>
                    </tr>
                  )}
                </For>
              </tbody>
            </table>
          </Show>
        </Panel>
      </div>

      {/* Players row: form and fortune */}
      <div class="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Running hot */}
        <Panel
          title="Running hot"
          delay={400}
          info="Points actually banked vs what the model expected from those exact fixtures. Positive delta = beating the forecast."
        >
          <Show
            when={formCheck()}
            fallback={<p class="text-sm text-text-muted">No results yet — form shows up after the first matches.</p>}
          >
            <FormTable entries={formCheck()!.hot} nav={props.nav} analytics={props.analytics} tone="green" empty="Nobody is beating the model yet." />
          </Show>
        </Panel>

        {/* Running cold */}
        <Panel
          title="Running cold"
          delay={440}
          info="Points actually banked vs what the model expected from those exact fixtures. Negative delta = letting the forecast down."
        >
          <Show
            when={formCheck()}
            fallback={<p class="text-sm text-text-muted">No results yet — form shows up after the first matches.</p>}
          >
            <FormTable entries={formCheck()!.cold} nav={props.nav} analytics={props.analytics} tone="red" empty="Nobody is letting the model down." />
          </Show>
        </Panel>

        {/* Blessed draws */}
        <Panel
          title="Blessed draws"
          delay={480}
          info="Draw luck: I re-randomize the entire group draw thousands of times and simulate each universe — a player's luck is where their actual draw lands in their own empirical distribution, no normality assumed. Equity = expected knockout rounds reached with this draw vs a neutral one."
        >
          <Show when={drawLuck()} fallback={waiting}>
            <LuckTable entries={drawLuck()!.blessed} nav={props.nav} analytics={props.analytics} tone="green" />
          </Show>
        </Panel>

        {/* Cursed draws */}
        <Panel
          title="Cursed draws"
          delay={520}
          info="Draw luck: where the actual draw lands in each player's own re-randomized distribution — these are the players the lottery treated worst."
        >
          <Show when={drawLuck()} fallback={waiting}>
            <LuckTable entries={drawLuck()!.cursed} nav={props.nav} analytics={props.analytics} tone="red" />
          </Show>
        </Panel>
      </div>

      {/* Bubble battles */}
      <Panel
        title="Bubble battles"
        delay={560}
        info="The hardest groups to get out of — the second ticket is up for grabs because #2's advancing odds are low and #3 is breathing down their neck. Shows the #2 vs #3 gap."
      >
        <Show when={bubbleBattles().length > 0} fallback={waiting}>
          <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <For each={bubbleBattles()}>
              {g => (
                <div class="bg-bg-primary/60 border border-white/5 rounded-lg p-3">
                  <div class="flex justify-between items-baseline mb-2">
                    <span
                      class="wc-link text-xs font-semibold text-accent-orange"
                      onClick={() => props.nav.toGroup(g.group)}
                      title={`Open ${g.group}`}
                    >
                      {g.group}
                    </span>
                    <span class="text-[10px] text-text-muted">
                      #2 vs #3 gap {fmtPct(Math.max(g.gap, 0), 0)}
                    </span>
                  </div>
                  <table class="w-full text-xs border-collapse">
                    <thead>
                      <tr class="text-[10px] text-text-muted uppercase tracking-wider border-b border-white/10">
                        <th class="py-1 pr-1 text-right w-5">#</th>
                        <th class="py-1 px-2 text-left">Player</th>
                        <th class="py-1 pl-2 text-right w-14" title="Reaches the Round of 32">Adv</th>
                      </tr>
                    </thead>
                    <tbody class="divide-y divide-white/5">
                      <For each={g.members}>
                        {(m, i) => (
                          <tr>
                            <td class="py-1.5 pr-1 text-right font-mono text-text-muted">{i() + 1}</td>
                            <td class="py-1.5 px-2 truncate max-w-[110px]">
                              <PlayerLink
                                name={m.name}
                                nav={props.nav}
                                class={i() === 1 || i() === 2 ? 'text-text-primary font-medium' : 'text-text-muted'}
                              />
                              <SeedTag name={m.name} analytics={props.analytics} />
                            </td>
                            <td class="py-1.5 pl-2 text-right font-mono tabular-nums text-text-secondary">
                              {fmtPct(m.pAdvance, 0)}
                            </td>
                          </tr>
                        )}
                      </For>
                    </tbody>
                  </table>
                </div>
              )}
            </For>
          </div>
        </Show>
      </Panel>

      {/* Methodology */}
      <Panel title="How this works" delay={580}>
        <div class="text-xs text-text-secondary space-y-2 leading-relaxed">
          <p>
            I pull the live schedule and results straight from the official World Cup dashboard,
            then match every player to their tracker coverage. Each match is best of 1: a
            uniformly random land location is drawn, and whoever has a point closer to it wins —
            matches can't draw, someone always takes it. Group wins are worth 3 points; tables
            tie-break by head-to-head, mini-table, then cumulative distance.
          </p>
          <p>
            For the forecast I measure every player's closest distance to thousands of random
            land seeds, then simulate the entire remaining tournament thousands of times — group
            tables with the official tiebreakers (head-to-head, mini-table, cumulative distance),
            the runner-up wildcard table, and the full bracket. Matches that have already been
            played are locked to their real results, so the odds sharpen as the cup progresses.
            Strength ratings come from an exact round-robin of all entrants over the same seeds —
            no group luck involved.
          </p>
          <p class="text-text-muted">
            Players I can't find tracker data for are treated as having no coverage (they lose
            any match against someone with data) — fix their mapping in Setup &amp; player
            matching above if I got it wrong.
          </p>
        </div>
      </Panel>
    </div>
  );
}

function MatchTable(props: {
  items: { match: WCMatch; stats: { win: number; draw: number; loss: number } }[];
  nav: WCViewProps['nav'];
  analytics: WCViewProps['analytics'];
  tag: (m: WCMatch) => JSX.Element;
}) {
  return (
    <table class="w-full text-xs border-collapse">
      <thead>
        <tr class="text-[10px] text-text-muted uppercase tracking-wider border-b border-white/10">
          <th class="py-1.5 pr-1 text-right w-6">#</th>
          <th class="py-1.5 px-2 text-left">Player 1</th>
          <th class="py-1.5 px-1 text-right w-11">Win</th>
          <th class="py-1.5 px-1 w-20">Odds</th>
          <th class="py-1.5 px-1 text-left w-11">Win</th>
          <th class="py-1.5 px-2 text-left">Player 2</th>
          <th class="py-1.5 pl-2 text-left w-20"></th>
        </tr>
      </thead>
      <tbody class="divide-y divide-white/5">
        <For each={props.items} keyed={(x) => matchKey(x.match)}>
          {(x, i) => (
            <tr
              class="hover:bg-white/[0.03] cursor-pointer transition-colors"
              onClick={() => props.nav.toMatchup(x().match.p1, x().match.p2)}
              title="Open in Head to Head"
            >
              <td class="py-1.5 pr-1 text-right font-mono text-text-muted">{i() + 1}</td>
              <td class="py-1.5 px-2 truncate max-w-[100px]">
                <span style={{ color: COLOR_A }}>
                  <PlayerLink name={x().match.p1} nav={props.nav} class="font-medium" />
                </span>
                <SeedTag name={x().match.p1} analytics={props.analytics} />
              </td>
              <td class="py-1.5 px-1 text-right font-mono tabular-nums" style={{ color: COLOR_A }}>
                {fmtPct(x().stats.win, 0)}
              </td>
              <td class="py-1.5 px-1">
                <TriBar win={x().stats.win} draw={x().stats.draw} loss={x().stats.loss} />
              </td>
              <td class="py-1.5 px-1 font-mono tabular-nums" style={{ color: COLOR_B }}>
                {fmtPct(x().stats.loss, 0)}
              </td>
              <td class="py-1.5 px-2 truncate max-w-[100px]">
                <span style={{ color: COLOR_B }}>
                  <PlayerLink name={x().match.p2} nav={props.nav} class="font-medium" />
                </span>
                <SeedTag name={x().match.p2} analytics={props.analytics} />
              </td>
              <td class="py-1.5 pl-2 whitespace-nowrap">{props.tag(x().match)}</td>
            </tr>
          )}
        </For>
      </tbody>
    </table>
  );
}

function FormTable(props: {
  entries: {
    name: string;
    wins: number;
    draws: number;
    losses: number;
    points: number;
    expPoints: number;
    delta: number;
  }[];
  nav: WCViewProps['nav'];
  analytics: WCViewProps['analytics'];
  tone: 'green' | 'red';
  empty: string;
}) {
  return (
    <Show
      when={props.entries.length > 0}
      fallback={<p class="text-xs text-text-muted">{props.empty}</p>}
    >
      <table class="w-full text-xs border-collapse">
        <thead>
          <tr class="text-[10px] text-text-muted uppercase tracking-wider border-b border-white/10">
            <th class="py-1.5 pr-1 text-right w-6">#</th>
            <th class="py-1.5 px-2 text-left">Player</th>
            <th class="py-1.5 px-2 text-right w-16">Record</th>
            <th class="py-1.5 px-2 text-right w-12">Pts</th>
            <th class="py-1.5 px-2 text-right w-12" title="Points the model expected from the same fixtures">
              xPts
            </th>
            <th class="py-1.5 pl-2 text-right w-14">Δ</th>
          </tr>
        </thead>
        <tbody class="divide-y divide-white/5">
          <For each={props.entries} keyed={(p) => p.name}>
            {(p, i) => (
              <tr class="hover:bg-white/[0.03] transition-colors">
                <td class="py-1.5 pr-1 text-right font-mono text-text-muted">{i() + 1}</td>
                <td class="py-1.5 px-2 truncate max-w-[140px]">
                  <PlayerLink name={p().name} nav={props.nav} class="text-text-primary font-medium" />
                  <SeedTag name={p().name} analytics={props.analytics} />
                </td>
                <td class="py-1.5 px-2 text-right font-mono tabular-nums text-text-muted">
                  {p().wins}-{p().draws}-{p().losses}
                </td>
                <td class="py-1.5 px-2 text-right font-mono tabular-nums text-text-primary">
                  {p().points}
                </td>
                <td class="py-1.5 px-2 text-right font-mono tabular-nums text-text-secondary">
                  {p().expPoints.toFixed(1)}
                </td>
                <td
                  class={`py-1.5 pl-2 text-right font-mono tabular-nums font-semibold ${
                    props.tone === 'green' ? 'text-accent-green' : 'text-accent-red'
                  }`}
                >
                  {fmtDelta(p().delta)}
                </td>
              </tr>
            )}
          </For>
        </tbody>
      </table>
    </Show>
  );
}

function LuckTable(props: {
  entries: { name: string; actualEquity: number; nullEquity: number; pct: number }[];
  nav: WCViewProps['nav'];
  analytics: WCViewProps['analytics'];
  tone: 'green' | 'red';
}) {
  return (
    <table class="w-full text-xs border-collapse">
      <thead>
        <tr class="text-[10px] text-text-muted uppercase tracking-wider border-b border-white/10">
          <th class="py-1.5 pr-1 text-right w-6">#</th>
          <th class="py-1.5 px-2 text-left">Player</th>
          <th
            class="py-1.5 px-2 text-right w-16"
            title="Expected knockout rounds reached with this draw"
          >
            Equity
          </th>
          <th class="py-1.5 px-2 text-right w-16" title="Equity under a neutral, re-randomized draw">
            Neutral
          </th>
          <th class="py-1.5 pl-2 text-right w-20" title="Where the actual draw lands in this player's own redraw distribution">
            Luck
          </th>
        </tr>
      </thead>
      <tbody class="divide-y divide-white/5">
        <For each={props.entries} keyed={(e) => e.name}>
          {(e, i) => (
            <tr class="hover:bg-white/[0.03] transition-colors">
              <td class="py-1.5 pr-1 text-right font-mono text-text-muted">{i() + 1}</td>
              <td class="py-1.5 px-2 truncate max-w-[140px]">
                <PlayerLink name={e().name} nav={props.nav} class="text-text-primary font-medium" />
                <SeedTag name={e().name} analytics={props.analytics} />
              </td>
              <td class="py-1.5 px-2 text-right font-mono tabular-nums text-text-primary">
                {e().actualEquity.toFixed(1)}
              </td>
              <td class="py-1.5 px-2 text-right font-mono tabular-nums text-text-secondary">
                {e().nullEquity.toFixed(1)}
              </td>
              <td
                class={`py-1.5 pl-2 text-right font-mono tabular-nums font-semibold ${
                  props.tone === 'green' ? 'text-accent-green' : 'text-accent-red'
                }`}
              >
                {luckChip(e().pct)}
              </td>
            </tr>
          )}
        </For>
      </tbody>
    </table>
  );
}
