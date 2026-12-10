import { createMemo, createSignal, For, Match, Show, Switch } from 'solid-js';
import { Tabs } from '@tpg-kit/ui';
import { rounds, lockedRounds, competitionFormat, teams, working, playerName } from '../stores/host';
import { computeStandings, formatLabel, type Standings } from '@tpg-kit/scoring';
import type { BracketStandings, SwissStandings, GroupStandings } from '@tpg-kit/scoring';
import { competitionStats } from '@tpg-kit/scoring';
import { ScoreStandings, BracketView, SwissTable, GroupTables } from './standings-views';
import { FlagName } from '@tpg-kit/ui';

type Tab = 'standings' | 'stats';

/**
 * Read-only standings for the active competition. Per-round leaderboards live
 * on the Leaderboard page (page locked rounds with the round bar); publishing
 * and exports live there too.
 */
export function ScoreboardMode() {
  const [tab, setTab] = createSignal<Tab>('standings');
  const standings = createMemo(() => computeStandings(rounds(), competitionFormat(), teams(), playerName));
  const stats = createMemo(() => competitionStats(rounds(), competitionFormat(), teams()));
  const hasRounds = createMemo(() => lockedRounds().length > 0);

  return (
    <div class="h-full overflow-y-auto">
      <div class="max-w-3xl mx-auto px-4 py-6 space-y-4">
        {/* Header */}
        <div class="min-w-0">
          <h1 class="text-lg font-semibold text-text-primary truncate">{working.name}</h1>
          <div class="flex items-center gap-2 mt-1 text-sm text-text-muted">
            <span class="px-2 py-0.5 text-[11px] rounded-full bg-accent-blue/15 text-accent-blue">{formatLabel(competitionFormat())}</span>
            <span>
              {lockedRounds().length} round{lockedRounds().length === 1 ? '' : 's'} played
            </span>
          </div>
        </div>

        <Tabs
          tabs={[
            { id: 'standings', label: 'Standings' },
            { id: 'stats', label: 'Stats' },
          ]}
          activeTab={tab()}
          onTabChange={(id) => setTab(id as Tab)}
        />

        <Show
          when={hasRounds() || rounds().length > 0}
          fallback={<div class="text-sm text-text-muted py-8 text-center">No rounds yet — start one from the Round page.</div>}
        >
          <Switch>
            <Match when={tab() === 'standings'}>
              <Show when={hasRounds()} fallback={<div class="text-sm text-text-muted">Lock a round to build the standings.</div>}>
                <Switch>
                  {/* Each view takes the standings through its Match: a view never sees another kind's as the kind changes. */}
                  <Match when={standings().kind === 'bracket' && (standings() as BracketStandings)}>{(st) => <BracketView st={st()} />}</Match>
                  <Match when={standings().kind === 'swiss' && (standings() as SwissStandings)}>{(st) => <SwissTable st={st()} />}</Match>
                  <Match when={standings().kind === 'group' && (standings() as GroupStandings)}>{(st) => <GroupTables st={st()} />}</Match>
                  <Match when={standings() as Standings}>{(st) => <ScoreStandings st={st()} />}</Match>
                </Switch>
              </Show>
            </Match>

            <Match when={tab() === 'stats'}>
              <Show when={stats().length > 0} fallback={<div class="text-sm text-text-muted">Lock a round to see stats.</div>}>
                <div class="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  <For each={stats()}>
                    {(s) => (
                      <div class="px-3 py-2.5 rounded-lg bg-bg-tertiary/50 border border-white/10">
                        <div class="text-[11px] text-text-muted">{s.label}</div>
                        <div class="text-sm font-semibold text-text-primary truncate" title={s.value}>
                          <FlagName text={s.value} />
                        </div>
                        <Show when={s.detail}>
                          <div class="text-[11px] text-text-secondary truncate">{s.detail}</div>
                        </Show>
                      </div>
                    )}
                  </For>
                </div>
              </Show>
            </Match>
          </Switch>
        </Show>
      </div>
    </div>
  );
}
