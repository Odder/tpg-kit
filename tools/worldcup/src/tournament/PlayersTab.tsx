// The whole field at a glance, sortable on anything.
//
// One player in depth lives on the Profile tab — clicking a row goes there,
// because the individual's numbers and map deserve the top of a page rather
// than the bottom of an eighty-row table.

import { type Accessor, createMemo, createSignal, For, Show } from 'solid-js';
import { powerRanks } from '@tpg-kit/bracket';
import { Panel, SortHeader, NoDataIcon, bySort, fmtPct, fmtSigned, fmtStrength, luckChip, type TTViewProps } from './shared';

interface PlayersTabProps extends TTViewProps {
  selected: Accessor<number | null>;
  onSelect: (index: number | null) => void;
}

interface FieldRow extends Record<string, unknown> {
  index: number;
  name: string;
  seed: number;
  power: number;
  /** Official seed minus power rank — the seeding's disagreement with the model. */
  seedGap: number;
  rating: number;
  title: number;
  expWins: number;
  luck: number | null;
  formDelta: number | null;
  played: number;
  hasData: boolean;
}

export function PlayersTab(props: PlayersTabProps) {
  // Opens on the title race, which is what everyone looks at first.
  const [sort, setSort] = createSignal({ field: 'title', desc: true });

  const ranks = createMemo(() => {
    const s = props.strength();
    return s ? powerRanks(s) : null;
  });

  const rows = createMemo<FieldRow[]>(() => {
    const b = props.bracket();
    const f = props.forecast();
    const s = props.strength();
    if (!b || !f || !s) return [];
    const luckByIndex = new Map((props.drawLuck() ?? []).map((l) => [l.index, l]));
    const rank = ranks();
    const roster = props.roster();
    const form = props.form();
    return b.participants.map((p, i) => {
      const fm = form.get(i);
      return {
        index: i,
        name: p.name,
        seed: p.seed,
        power: rank ? rank[i] : 0,
        seedGap: rank ? p.seed - rank[i] : 0,
        rating: s[i],
        title: f.champion[i],
        expWins: f.expWins[i],
        luck: luckByIndex.get(i)?.pct ?? null,
        formDelta: fm && fm.played > 0 ? fm.delta : null,
        played: fm?.played ?? 0,
        hasData: !!roster.get(p.name)?.sourceId,
      };
    });
  });

  const anyPlayed = createMemo(() => rows().some((r) => r.played > 0));
  const sorted = createMemo(() => [...rows()].sort(bySort<FieldRow>(sort(), (r) => r.name)));

  return (
    <div class="space-y-4">
      <Panel
        title="The field"
        delay={0}
        info="Rating is expected score against everyone else in this field, 0–100 — pure coverage, nothing to do with where they landed in the draw. Power rank is that rating turned into a seeding, so the gap against the official seed is the seeding committee's disagreement with the model."
        headerRight={<span class="text-[10px] text-text-muted uppercase tracking-wider">click a column to sort · a row for the full profile</span>}
      >
        <div class="overflow-x-auto">
          <table class="w-full text-xs border-collapse">
            <thead class="sticky top-0 bg-bg-secondary z-10">
              <tr class="text-[10px] text-text-muted uppercase tracking-wider border-b border-white/10">
                <SortHeader label="Seed" field="seed" sort={sort} setSort={setSort} class="text-right w-14" />
                <SortHeader label="Player" field="name" sort={sort} setSort={setSort} class="text-left" />
                <SortHeader
                  label="Power"
                  field="power"
                  sort={sort}
                  setSort={setSort}
                  class="text-right w-16"
                  title="Where the coverage model would have seeded them"
                />
                <SortHeader
                  label="±"
                  field="seedGap"
                  sort={sort}
                  setSort={setSort}
                  class="text-right w-12"
                  title="Official seed minus power rank — positive means the seeding sold them short"
                />
                <SortHeader
                  label="Rating"
                  field="rating"
                  sort={sort}
                  setSort={setSort}
                  class="text-right w-16"
                  title="Expected score against the whole field"
                />
                <SortHeader label="Title" field="title" sort={sort} setSort={setSort} class="text-right w-16" />
                <SortHeader
                  label="Exp. wins"
                  field="expWins"
                  sort={sort}
                  setSort={setSort}
                  class="text-right w-20"
                  title="Matches won on average, across the whole bracket"
                />
                <SortHeader
                  label="Draw"
                  field="luck"
                  sort={sort}
                  setSort={setSort}
                  class="text-right w-20"
                  title="Where this draw sits among the draws they could have had"
                />
                <Show when={anyPlayed()}>
                  <SortHeader
                    label="Form"
                    field="formDelta"
                    sort={sort}
                    setSort={setSort}
                    class="text-right w-16"
                    title="Wins minus what the model expected from the matches they've played"
                  />
                </Show>
              </tr>
            </thead>
            <tbody class="divide-y divide-white/5">
              {/* The rows are made anew for every pass of the simulation: a row is kept by its player, and a sort moves it. */}
              {/* A row that stays can lose its luck or its form (another bracket, the same seat), and what is under a <Show> may be asked once more as it closes: those two are read through ?? 0. */}
              <For each={sorted()} keyed={(row) => row.index}>
                {(row) => (
                  <tr
                    class={['hover:bg-white/[0.03] transition-colors cursor-pointer', { 'bg-accent-blue/10': props.me()?.index === row().index }]}
                    onClick={() => props.nav.toPlayer(row().index)}
                    title="Open their profile"
                  >
                    <td class="py-1.5 px-2 text-right font-mono tabular-nums text-text-muted">{row().seed}</td>
                    <td class="py-1.5 px-2 text-text-primary">
                      <span class="flex items-center gap-1.5 min-w-0">
                        <span class="truncate">{row().name}</span>
                        <Show when={props.me()?.index === row().index}>
                          <span class="text-[9px] uppercase tracking-wider text-accent-blue shrink-0">you</span>
                        </Show>
                        <Show when={!row().hasData}>
                          <span title="No tracker data — the model has nothing to weigh them with">
                            <NoDataIcon />
                          </span>
                        </Show>
                      </span>
                    </td>
                    <td class="py-1.5 px-2 text-right font-mono tabular-nums text-text-secondary">#{row().power}</td>
                    <td
                      class={[
                        'py-1.5 px-2 text-right font-mono tabular-nums',
                        {
                          'text-accent-green': row().seedGap > 4,
                          'text-accent-red': row().seedGap < -4,
                          'text-text-muted': Math.abs(row().seedGap) <= 4,
                        },
                      ]}
                    >
                      {fmtSigned(row().seedGap)}
                    </td>
                    <td class="py-1.5 px-2 text-right font-mono tabular-nums text-text-secondary">{fmtStrength(row().rating)}</td>
                    <td class="py-1.5 px-2 text-right">
                      <span
                        class="tt-oddsbar inline-block px-1.5 rounded font-mono tabular-nums text-text-primary"
                        style={{ '--tt-p': `${Math.min(100, row().title * 300)}%` }}
                      >
                        {fmtPct(row().title)}
                      </span>
                    </td>
                    <td class="py-1.5 px-2 text-right font-mono tabular-nums text-text-secondary">{row().expWins.toFixed(2)}</td>
                    <td class="py-1.5 px-2 text-right font-mono tabular-nums text-[10px]">
                      <Show when={row().luck !== null && row().hasData} fallback={<span class="text-text-muted">—</span>}>
                        <span
                          class={{
                            'text-accent-green': (row().luck ?? 0) >= 0.75,
                            'text-accent-red': (row().luck ?? 0) <= 0.25,
                            'text-text-muted': (row().luck ?? 0) > 0.25 && (row().luck ?? 0) < 0.75,
                          }}
                        >
                          {luckChip(row().luck ?? 0)}
                        </span>
                      </Show>
                    </td>
                    <Show when={anyPlayed()}>
                      <td class="py-1.5 px-2 text-right font-mono tabular-nums">
                        <Show when={row().formDelta !== null} fallback={<span class="text-text-muted">—</span>}>
                          <span
                            class={{
                              'text-accent-green': (row().formDelta ?? 0) > 0.15,
                              'text-accent-red': (row().formDelta ?? 0) < -0.15,
                              'text-text-muted': Math.abs(row().formDelta ?? 0) <= 0.15,
                            }}
                          >
                            {fmtSigned(row().formDelta ?? 0, 1)}
                          </span>
                        </Show>
                      </td>
                    </Show>
                  </tr>
                )}
              </For>
            </tbody>
          </table>
        </div>
      </Panel>
    </div>
  );
}
