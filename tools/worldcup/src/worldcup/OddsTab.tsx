import { createMemo, createSignal, For, Show } from 'solid-js';
import { medianDistance } from '@tpg-kit/worldcup';
import { formatDistance } from '@tpg-kit/shell/settings';
import { type WCViewProps, Panel, PctCell, PlayerLink, fmtStrength, groupLetter, NoDataIcon } from './shared';

type SortKey = 'name' | 'group' | 'seed' | 'strength' | 'expPoints' | 'pAdvance' | 'pR16' | 'pQF' | 'pSF' | 'pFinal' | 'pChampion' | 'coverage';

const COLUMNS: { key: SortKey; label: string; title: string }[] = [
  { key: 'seed', label: 'Seed', title: 'Power seeding — rank by round-robin strength vs the whole field' },
  { key: 'strength', label: 'Strength', title: 'Strength: expected score (0–100) from playing every other entrant over all land seeds' },
  { key: 'expPoints', label: 'xPts', title: 'Expected group-stage points' },
  { key: 'pAdvance', label: 'R32', title: 'Reaches the Round of 32' },
  { key: 'pR16', label: 'R16', title: 'Reaches the Round of 16' },
  { key: 'pQF', label: 'QF', title: 'Reaches the quarterfinals' },
  { key: 'pSF', label: 'SF', title: 'Reaches the semifinals' },
  { key: 'pFinal', label: 'Final', title: 'Reaches the final' },
  { key: 'pChampion', label: 'Champion', title: 'Wins the whole thing' },
  { key: 'coverage', label: 'Coverage', title: 'Median distance to a random land location' },
];

/** A cell's value in its own words, or a dash where there is none. */
const orDash = (value: number | null, words: (value: number) => string) => (value === null ? '—' : words(value));

/** Full sortable odds table for all 68 players. */
export function OddsTab(props: WCViewProps) {
  const [sortKey, setSortKey] = createSignal<SortKey>('pChampion');
  const [sortAsc, setSortAsc] = createSignal(false);
  const [query, setQuery] = createSignal('');

  const coverageByName = createMemo(() => {
    const out = new Map<string, number>();
    for (const [name, row] of props.rowByName()) {
      if (row) out.set(name, medianDistance(row));
    }
    return out;
  });

  const rows = createMemo(() => {
    const o = props.odds();
    if (!o) return [];
    const coverage = coverageByName();
    const analytics = props.analytics();
    const q = query().toLowerCase().trim();
    const key = sortKey();
    const dir = sortAsc() ? 1 : -1;

    const list = o.players
      .filter((p) => !q || p.name.toLowerCase().includes(q))
      .map((p) => ({
        ...p,
        coverage: coverage.get(p.name) ?? null,
        seed: analytics?.seedByName.get(p.name) ?? null,
        strength: analytics ? analytics.strength[analytics.indexByName.get(p.name) ?? 0] : null,
      }));

    list.sort((a, b) => {
      let cmp: number;
      if (key === 'name') cmp = a.name.localeCompare(b.name);
      else if (key === 'group') cmp = a.group.localeCompare(b.group);
      else if (key === 'seed') cmp = (a.seed ?? Infinity) - (b.seed ?? Infinity);
      else if (key === 'strength') cmp = (a.strength ?? -1) - (b.strength ?? -1);
      else if (key === 'coverage') {
        // Missing coverage always sorts last regardless of direction.
        if (a.coverage === null && b.coverage === null) cmp = 0;
        else if (a.coverage === null) return 1;
        else if (b.coverage === null) return -1;
        // Lower median distance = better coverage, so flip the natural order.
        else cmp = b.coverage - a.coverage;
      } else cmp = a[key] - b[key];
      return cmp * dir || b.pChampion - a.pChampion;
    });
    return list;
  });

  function toggleSort(key: SortKey) {
    if (sortKey() === key) setSortAsc((v) => !v);
    else {
      setSortKey(key);
      setSortAsc(key === 'name' || key === 'group' || key === 'seed');
    }
  }

  const arrow = (key: SortKey) => (sortKey() === key ? (sortAsc() ? ' ↑' : ' ↓') : '');

  return (
    <Panel
      title="Tournament odds"
      info="Round columns show the chance of reaching that stage — Champion is winning the final. Strength is the expected score (0–100) from a round-robin against the whole field, independent of group draw; Seed ranks everyone by it. Coverage is the median distance to a random land location, lower is better. Percentages carry a little Monte Carlo noise."
      headerRight={
        <input
          type="text"
          placeholder="Search players…"
          value={query()}
          onInput={(e) => setQuery(e.currentTarget.value)}
          class="bg-bg-primary border border-white/10 rounded-lg px-2.5 py-1 text-xs text-text-primary
                 placeholder:text-text-muted focus:outline-none focus:border-accent-blue/50 w-44"
        />
      }
    >
      <Show when={props.odds()} fallback={<p class="text-sm text-text-muted">Waiting for the first forecast run…</p>}>
        <div class="overflow-x-auto -mx-4 px-4">
          <table class="w-full text-xs border-collapse">
            <thead>
              <tr class="text-text-muted uppercase tracking-wider text-[10px] border-b border-white/10">
                <th class="py-2 pr-2 text-right w-8">#</th>
                <th class="py-2 px-2 text-left cursor-pointer hover:text-text-primary" onClick={() => toggleSort('name')}>
                  Player{arrow('name')}
                </th>
                <th class="py-2 px-2 text-left cursor-pointer hover:text-text-primary" onClick={() => toggleSort('group')}>
                  Grp{arrow('group')}
                </th>
                <For each={COLUMNS}>
                  {(col) => (
                    <th
                      class="py-2 px-2 text-right cursor-pointer hover:text-text-primary whitespace-nowrap"
                      title={col.title}
                      onClick={() => toggleSort(col.key)}
                    >
                      {col.label}
                      {arrow(col.key)}
                    </th>
                  )}
                </For>
              </tr>
            </thead>
            <tbody class="divide-y divide-white/5">
              {/* The rows are made anew for every search, sort and pass of the simulation: a row is kept by its player, and a sort moves it. */}
              <For each={rows()} keyed={(p) => p.name}>
                {(p, i) => (
                  <tr class="hover:bg-white/[0.03] transition-colors">
                    <td class="py-1 pr-2 text-right font-mono text-text-muted">{i() + 1}</td>
                    <td class="py-1 px-2 text-text-primary font-medium whitespace-nowrap">
                      <PlayerLink name={p().name} nav={props.nav} />
                      <Show when={p().coverage === null}>
                        <span title="No tracker data — auto-loses simulated matches">
                          {' '}
                          <NoDataIcon />
                        </span>
                      </Show>
                    </td>
                    <td class="wc-link py-1 px-2 text-text-muted" onClick={() => props.nav.toGroup(p().group)} title={`Open ${p().group}`}>
                      {groupLetter(p().group)}
                    </td>
                    <td class="py-1 px-1 text-right font-mono tabular-nums text-text-muted">{p().seed !== null ? `#${p().seed}` : '—'}</td>
                    <td class="py-1 px-1 font-mono">
                      <div
                        class="px-2 py-1 rounded text-right tabular-nums"
                        style={{
                          background: `linear-gradient(to right, #f9731626 ${(p().strength ?? 0) * 100}%, transparent ${(p().strength ?? 0) * 100}%)`,
                        }}
                      >
                        {orDash(p().strength, fmtStrength)}
                      </div>
                    </td>
                    <td class="py-1 px-1 text-right font-mono tabular-nums text-text-secondary">{p().expPoints.toFixed(1)}</td>
                    <td class="py-1 px-1 font-mono">
                      <PctCell value={p().pAdvance} />
                    </td>
                    <td class="py-1 px-1 font-mono">
                      <PctCell value={p().pR16} />
                    </td>
                    <td class="py-1 px-1 font-mono">
                      <PctCell value={p().pQF} />
                    </td>
                    <td class="py-1 px-1 font-mono">
                      <PctCell value={p().pSF} />
                    </td>
                    <td class="py-1 px-1 font-mono">
                      <PctCell value={p().pFinal} />
                    </td>
                    <td class="py-1 px-1 font-mono">
                      <PctCell value={p().pChampion} color="#eab308" />
                    </td>
                    <td class="py-1 px-2 text-right font-mono tabular-nums text-text-secondary whitespace-nowrap">{orDash(p().coverage, formatDistance)}</td>
                  </tr>
                )}
              </For>
            </tbody>
          </table>
        </div>
      </Show>
    </Panel>
  );
}
