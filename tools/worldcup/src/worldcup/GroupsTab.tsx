import { type Accessor, createEffect, createMemo, For, Show } from 'solid-js';
import { buildGroupTable, type MatchScore, type PlayerOdds } from '@tpg-kit/worldcup';
import { type WCViewProps, Panel, PlayerLink, SeedTag, fmtPct, fmtStrength, NoDataIcon, groupLetter } from './shared';

interface GroupsTabProps extends WCViewProps {
  /** Group to scroll to and flash after a cross-tab jump. */
  focusGroup: Accessor<string>;
}

interface GroupRow {
  name: string;
  hasData: boolean;
  realPoints: number;
  realPlayed: number;
  odds: PlayerOdds | null;
}

/** Per-group cards: current table plus forecast odds for every member. */
export function GroupsTab(props: GroupsTabProps) {
  const groups = createMemo(() => {
    const d = props.data();
    if (!d) return [];
    const oddsByName = new Map((props.odds()?.players ?? []).map((p) => [p.name, p]));
    const rows = props.rowByName();
    const analytics = props.analytics();
    // Power rank of each group among all 17 (1 = strongest).
    const powerRank = new Map<string, number>();
    analytics?.groupStrengths.forEach((g, i) => powerRank.set(g.group, i + 1));
    const avgStrength = new Map<string, number>();
    analytics?.groupStrengths.forEach((g) => avgStrength.set(g.group, g.avg));

    return [...d.groups.keys()].sort().map((group) => {
      const members = d.groups.get(group)!;
      const realScores: MatchScore[] = d.matches
        .filter((m) => m.round === 'Group' && m.group === group && m.s1 !== null && m.s2 !== null)
        .map((m) => ({ p1: m.p1, p2: m.p2, s1: m.s1!, s2: m.s2! }));
      const table = buildGroupTable(group, members, realScores);

      const groupRows: GroupRow[] = table.map((r) => ({
        name: r.name,
        hasData: !!rows.get(r.name),
        realPoints: r.points,
        realPlayed: r.played,
        odds: oddsByName.get(r.name) ?? null,
      }));

      // Before results exist the real table carries no signal — order by forecast.
      const anyPlayed = realScores.length > 0;
      if (!anyPlayed) {
        groupRows.sort((a, b) => (b.odds?.pAdvance ?? 0) - (a.odds?.pAdvance ?? 0));
      }

      return {
        group,
        rows: groupRows,
        anyPlayed,
        powerRank: powerRank.get(group) ?? null,
        avgStrength: avgStrength.get(group) ?? null,
      };
    });
  });
  // After a toGroup() jump, scroll the card into view and flash it gold: again each time the cards are
  // worked out anew, as long as one is asked for. (Below the cards' memo: an effect reads what it
  // follows as it's made.)
  createEffect(
    () => (groups().length > 0 ? props.focusGroup() : ''),
    (target) => {
      if (!target) return;
      requestAnimationFrame(() => {
        const el = document.getElementById(`wc-group-${groupLetter(target)}`);
        if (!el) return;
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        el.classList.remove('wc-flash');
        void el.offsetWidth; // restart the animation
        el.classList.add('wc-flash');
      });
    },
  );

  return (
    <Show
      when={groups().length > 0}
      fallback={
        <Panel>
          <p class="text-sm text-text-muted">Waiting for live data…</p>
        </Panel>
      }
    >
      <div class="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
        <For each={groups()}>
          {(g, i) => (
            <div id={`wc-group-${groupLetter(g.group)}`} class="rounded-xl">
              <Panel
                title={g.group}
                delay={(i() % 9) * 55}
                headerRight={
                  <span class="text-[10px] text-text-muted uppercase tracking-wider">
                    <Show when={g.powerRank !== null}>
                      <span
                        class={g.powerRank === 1 ? 'text-accent-red font-semibold' : g.powerRank! >= 16 ? 'text-accent-green font-semibold' : ''}
                        title={`Mean strength ${g.avgStrength !== null ? fmtStrength(g.avgStrength) : '—'} — rank among all groups`}
                      >
                        power #{g.powerRank}
                      </span>
                      {' · '}
                    </Show>
                    {g.anyPlayed ? 'table · forecast' : 'forecast order'}
                  </span>
                }
              >
                <table class="w-full text-xs border-collapse">
                  <thead>
                    <tr class="text-[10px] text-text-muted uppercase tracking-wider border-b border-white/10">
                      <th class="py-1.5 text-left">Player</th>
                      <th class="py-1.5 text-right w-9" title="Current points (matches played)">
                        Pts
                      </th>
                      <th class="py-1.5 text-right w-10" title="Expected final group points">
                        xPts
                      </th>
                      <th class="py-1.5 text-right w-12" title="Wins the group">
                        1st
                      </th>
                      <th class="py-1.5 text-right w-14" title="Reaches the Round of 32 (group win or wildcard)">
                        Adv
                      </th>
                    </tr>
                  </thead>
                  <tbody class="divide-y divide-white/5">
                    <For each={g.rows}>
                      {(r, i) => (
                        <tr>
                          <td class="py-1.5 pr-2 truncate max-w-[120px]">
                            <PlayerLink
                              name={r.name}
                              nav={props.nav}
                              class={i() === 0 ? 'text-accent-green font-semibold' : i() === 1 ? 'text-accent-yellow font-medium' : 'text-text-secondary'}
                            />
                            <SeedTag name={r.name} analytics={props.analytics} />
                            <Show when={!r.hasData}>
                              <span title="No tracker data matched">
                                {' '}
                                <NoDataIcon />
                              </span>
                            </Show>
                          </td>
                          <td class="py-1.5 text-right font-mono tabular-nums text-text-primary">{r.realPlayed > 0 ? r.realPoints : '—'}</td>
                          <td class="py-1.5 text-right font-mono tabular-nums text-text-secondary">{r.odds ? r.odds.expPoints.toFixed(1) : '—'}</td>
                          <td class="py-1.5 text-right font-mono tabular-nums text-text-secondary">{r.odds ? fmtPct(r.odds.pGroupFirst, 0) : '—'}</td>
                          <td class="py-1.5 text-right font-mono tabular-nums text-text-primary">{r.odds ? fmtPct(r.odds.pAdvance, 0) : '—'}</td>
                        </tr>
                      )}
                    </For>
                  </tbody>
                </table>
              </Panel>
            </div>
          )}
        </For>
      </div>
    </Show>
  );
}
