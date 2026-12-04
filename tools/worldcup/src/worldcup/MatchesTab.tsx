import { For, Show, createMemo, createSignal } from 'solid-js';
import { computeMatchupStats, matchOutcome, type WCMatch } from '@tpg-kit/worldcup';
import { formatDistance } from '@tpg-kit/shell/settings';
import {
  type WCViewProps,
  Panel,
  TriBar,
  Badge,
  OutcomeBadge,
  PlayerLink,
  SeedTag,
  fmtPct,
  fmtMatchDate,
  groupLetter,
  COLOR_A,
  COLOR_B,
  type WCNav,
} from './shared';

type Filter = 'all' | 'upcoming' | 'played';

interface MatchView {
  match: WCMatch;
  played: boolean;
  stats: { win: number; draw: number; loss: number } | null;
}

/** Every fixture with live results or exact win/draw/loss odds. */
export function MatchesTab(props: WCViewProps) {
  const [filter, setFilter] = createSignal<Filter>('all');
  const [query, setQuery] = createSignal('');

  const views = createMemo<MatchView[]>(() => {
    const d = props.data();
    const rows = props.rowByName();
    const seedCount = props.seeds().length;
    if (!d) return [];
    return d.matches.map((m) => {
      const played = m.s1 !== null && m.s2 !== null;
      let stats = null;
      if (seedCount > 0) {
        const { win, draw, loss } = computeMatchupStats(rows.get(m.p1) ?? null, rows.get(m.p2) ?? null, seedCount);
        stats = { win, draw, loss };
      }
      return { match: m, played, stats };
    });
  });

  const filtered = createMemo(() => {
    const f = filter();
    const q = query().toLowerCase().trim();
    return views().filter((v) => {
      if (f === 'upcoming' && v.played) return false;
      if (f === 'played' && !v.played) return false;
      if (q && !v.match.p1.toLowerCase().includes(q) && !v.match.p2.toLowerCase().includes(q)) return false;
      return true;
    });
  });

  /** Consecutive matches sharing a date render under one date header. */
  const byDate = createMemo(() => {
    const out: { date: string; items: MatchView[] }[] = [];
    for (const v of filtered()) {
      const last = out[out.length - 1];
      if (last && last.date === v.match.date) last.items.push(v);
      else out.push({ date: v.match.date, items: [v] });
    }
    return out;
  });

  const filterButton = (f: Filter, label: string) => (
    <button
      class={`px-2.5 py-1 rounded-md text-xs font-medium transition-all ${
        filter() === f ? 'bg-accent-blue text-white' : 'text-text-secondary hover:text-text-primary hover:bg-white/5'
      }`}
      onClick={() => setFilter(f)}
    >
      {label}
    </button>
  );

  return (
    <Panel
      title="Match odds & results"
      info="Win odds are exact over the full land-seed pool, not Monte Carlo. Click an upcoming match to open it in Head to Head; click a name for the player explorer."
      headerRight={
        <div class="flex items-center gap-2">
          <div class="flex gap-0.5 p-0.5 bg-bg-tertiary/50 rounded-lg">
            {filterButton('all', 'All')}
            {filterButton('upcoming', 'Upcoming')}
            {filterButton('played', 'Played')}
          </div>
          <input
            type="text"
            placeholder="Search…"
            value={query()}
            onInput={(e) => setQuery(e.currentTarget.value)}
            class="bg-bg-primary border border-white/10 rounded-lg px-2.5 py-1 text-xs text-text-primary
                   placeholder:text-text-muted focus:outline-none focus:border-accent-blue/50 w-32"
          />
        </div>
      }
    >
      <Show when={byDate().length > 0} fallback={<p class="text-sm text-text-muted">No matches found.</p>}>
        <div class="space-y-4">
          <For each={byDate()}>
            {(day) => (
              <div>
                <div class="text-[10px] font-semibold text-text-muted uppercase tracking-wider mb-2">{fmtMatchDate(day.date) || 'Date TBD'}</div>
                <div class="space-y-2">
                  <For each={day.items}>{(v) => <MatchRow view={v} nav={props.nav} analytics={props.analytics} />}</For>
                </div>
              </div>
            )}
          </For>
        </div>
      </Show>
    </Panel>
  );
}

function MatchRow(props: { view: MatchView; nav: WCNav; analytics: WCViewProps['analytics'] }) {
  const m = () => props.view.match;
  const roundBadge = () => {
    const match = m();
    if (match.round === 'Group') return <Badge color="gray">Group {groupLetter(match.group ?? '')}</Badge>;
    return <Badge color="blue">{match.round}</Badge>;
  };

  // Played: closer wins, always.
  const outcome = () => {
    const match = m();
    return props.view.played ? matchOutcome(match.s1!, match.s2!) : null;
  };

  // The winner's pre-match chance over the land-seed pool (tie = half a win).
  const winnerProb = () => {
    const s = props.view.stats;
    const o = outcome();
    if (!s || !o || o === 'draw') return null;
    return o === 'p1' ? s.win + 0.5 * s.draw : s.loss + 0.5 * s.draw;
  };

  return (
    <div
      class={`bg-bg-primary/60 border border-white/5 rounded-lg px-3 py-2 ${
        !props.view.played ? 'cursor-pointer hover:border-accent-yellow/30 transition-colors' : ''
      }`}
      onClick={() => {
        if (!props.view.played) props.nav.toMatchup(m().p1, m().p2);
      }}
      title={!props.view.played ? 'Open in Head to Head' : undefined}
    >
      <div class="flex items-center gap-2 text-xs">
        <div class="w-20 shrink-0">{roundBadge()}</div>
        <div class="flex-1 min-w-0">
          <Show
            when={props.view.played}
            fallback={
              <div>
                <div class="flex items-baseline justify-between gap-2 mb-1">
                  <span class="truncate font-medium" style={{ color: COLOR_A }}>
                    <PlayerLink name={m().p1} nav={props.nav} />
                    <SeedTag name={m().p1} analytics={props.analytics} />
                    <span class="ml-1.5 font-mono text-text-muted">{props.view.stats ? fmtPct(props.view.stats.win) : ''}</span>
                  </span>
                  <Show when={props.view.stats && props.view.stats!.draw >= 0.0005}>
                    <span class="font-mono text-text-muted shrink-0">tie {fmtPct(props.view.stats!.draw)}</span>
                  </Show>
                  <span class="truncate font-medium text-right" style={{ color: COLOR_B }}>
                    <span class="mr-1.5 font-mono text-text-muted">{props.view.stats ? fmtPct(props.view.stats.loss) : ''}</span>
                    <PlayerLink name={m().p2} nav={props.nav} />
                    <SeedTag name={m().p2} analytics={props.analytics} />
                  </span>
                </div>
                <Show when={props.view.stats}>
                  <TriBar win={props.view.stats!.win} draw={props.view.stats!.draw} loss={props.view.stats!.loss} />
                </Show>
              </div>
            }
          >
            <div class="flex items-center gap-2">
              <div class="flex flex-1 min-w-0 items-baseline justify-end gap-1">
                <PlayerLink
                  name={m().p1}
                  nav={props.nav}
                  class={`min-w-0 truncate text-right ${outcome() === 'p1' ? 'text-accent-green font-semibold' : 'text-text-secondary'}`}
                />
                <SeedTag name={m().p1} analytics={props.analytics} class="shrink-0" />
              </div>
              <div class="flex flex-col items-center shrink-0 w-44">
                <span class="font-mono tabular-nums text-text-primary bg-black/30 px-2 py-0.5 rounded">
                  {formatDistance(m().s1!)} · {formatDistance(m().s2!)}
                  <Show when={outcome() === 'draw'}>
                    <span class="text-text-muted"> (tie)</span>
                  </Show>
                </span>
                <Show when={winnerProb() !== null}>
                  <span class="mt-1">
                    <OutcomeBadge prob={winnerProb()!} />
                  </span>
                </Show>
              </div>
              <div class="flex flex-1 min-w-0 items-baseline gap-1">
                <PlayerLink
                  name={m().p2}
                  nav={props.nav}
                  class={`min-w-0 truncate ${outcome() === 'p2' ? 'text-accent-green font-semibold' : 'text-text-secondary'}`}
                />
                <SeedTag name={m().p2} analytics={props.analytics} class="shrink-0" />
              </div>
            </div>
          </Show>
        </div>
      </div>
    </div>
  );
}
