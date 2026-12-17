// Collapsed: one line saying how much of the roster the model can actually see.
// Expanded: the settings, and the full roster → tracker mapping with overrides.
//
// The override store is shared with the World Cup page on purpose — it's the
// same humans under the same Discord names, and a correction made once should
// hold everywhere.

import { type Accessor, createMemo, createSignal, For, Show } from 'solid-js';
import type { User } from '@tpg-kit/import';
import type { Bracket, RosterMatch } from '@tpg-kit/bracket';
import { Button } from '@tpg-kit/ui';
import { link } from '@tpg-kit/shell';
import { Badge } from './shared';

interface SetupPanelProps {
  bracket: Accessor<Bracket | null>;
  users: Accessor<User[]>;
  roster: Accessor<Map<string, RosterMatch>>;
  poolSize: Accessor<number>;
  setPoolSize: (n: number) => void;
  /** Whether the community alias map is available for name matching. */
  aliasMapReady: Accessor<boolean>;
  /** Why a given name found nothing — shown inline on unmatched rows. */
  explainUnmatched: (name: string) => string;
  redraws: Accessor<number>;
  setRedraws: (n: number) => void;
  onOverride: (name: string, sourceId: string | null | undefined) => void;
  onRefreshData: () => void;
  busy: Accessor<boolean>;
}

const POOL_OPTIONS = [2500, 5000, 10000, 20000];
const REDRAW_OPTIONS = [500, 2000, 5000, 20000];

export function SetupPanel(props: SetupPanelProps) {
  // The tracker's settings page (link(), D45's amendment); on a site without the tracker, null: the
  // words stay, in an <a> with neither href nor class, which shows as plain text.
  const trackerSettings = link('tracker:settings');
  const [expanded, setExpanded] = createSignal(false);
  const [editing, setEditing] = createSignal<string | null>(null);
  const [search, setSearch] = createSignal('');

  const matchedCount = createMemo(
    () => [...props.roster().values()].filter(m => m.sourceId).length,
  );
  const totalCount = createMemo(() => props.roster().size);
  const allMatched = createMemo(() => totalCount() > 0 && matchedCount() === totalCount());

  const candidates = createMemo(() => {
    const q = search().toLowerCase().trim();
    if (!q) return [];
    return props
      .users()
      .filter(u =>
        [u.name, u.username, ...(u.aliases ?? [])].some(n => n?.toLowerCase().includes(q)),
      )
      .slice(0, 10);
  });

  /** Unmatched first — that's what needs a human. */
  const sortedRoster = createMemo(() => {
    const b = props.bracket();
    if (!b) return [];
    const roster = props.roster();
    return b.participants
      .map(p => ({ participant: p, match: roster.get(p.name) }))
      .sort((a, z) => Number(!!a.match?.sourceId) - Number(!!z.match?.sourceId));
  });

  const confidenceBadge = (m: RosterMatch) => {
    if (!m.sourceId) return <Badge color="red">no data</Badge>;
    if (m.confidence === 'exact') return <Badge color="green">exact</Badge>;
    if (m.confidence === 'alias') return <Badge color="green">alias</Badge>;
    if (m.confidence === 'manual') return <Badge color="blue">manual</Badge>;
    return <Badge color="yellow">fuzzy</Badge>;
  };

  return (
    <div class="bg-bg-secondary border border-white/10 rounded-xl overflow-hidden">
      <button
        class="w-full flex items-center justify-between px-4 py-2.5 hover:bg-white/[0.03] transition-colors text-left"
        onClick={() => setExpanded(v => !v)}
      >
        <div class="flex items-center gap-3 text-xs text-text-secondary min-w-0">
          <span class="font-semibold text-text-primary text-sm shrink-0">
            Setup &amp; player matching
          </span>
          <span class={`shrink-0 ${allMatched() ? 'text-accent-green' : 'text-accent-yellow'}`}>
            {matchedCount()}/{totalCount()} matched
          </span>
          <span class="hidden sm:inline truncate">
            {props.poolSize().toLocaleString('en-US')} possible targets ·{' '}
            {props.redraws().toLocaleString('en-US')} re-draws
          </span>
        </div>
        <svg
          class={`w-4 h-4 text-text-muted transition-transform shrink-0 ${expanded() ? '' : '-rotate-90'}`}
          fill="none"
          stroke="currentColor"
          viewBox="0 0 24 24"
        >
          <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 9l-7 7-7-7" />
        </svg>
      </button>

      <Show when={expanded()}>
        <div class="px-4 pb-4 pt-1 border-t border-white/5 space-y-4">
          <div class="flex flex-wrap items-end gap-3">
            <label
              class="text-xs text-text-secondary"
              title="How many possible target locations every matchup is played over. More is smoother, and slower to measure."
            >
              <span class="block mb-1">Possible targets</span>
              <select
                value={props.poolSize()}
                onChange={e => props.setPoolSize(parseInt(e.currentTarget.value, 10))}
                class="bg-bg-primary border border-white/10 rounded-lg px-2.5 py-1.5 text-sm text-text-primary
                       focus:outline-none focus:border-accent-blue/50"
              >
                <For each={POOL_OPTIONS}>{n => <option value={n}>{n.toLocaleString('en-US')}</option>}</For>
              </select>
            </label>
            <label
              class="text-xs text-text-secondary"
              title="How many random re-draws of the bracket the draw-luck percentiles are measured against."
            >
              <span class="block mb-1">Draw-luck re-draws</span>
              <select
                value={props.redraws()}
                onChange={e => props.setRedraws(parseInt(e.currentTarget.value, 10))}
                class="bg-bg-primary border border-white/10 rounded-lg px-2.5 py-1.5 text-sm text-text-primary
                       focus:outline-none focus:border-accent-blue/50"
              >
                <For each={REDRAW_OPTIONS}>{n => <option value={n}>{n.toLocaleString('en-US')}</option>}</For>
              </select>
            </label>
            <Button size="sm" variant="secondary" onClick={props.onRefreshData} disabled={props.busy()}>
              Refresh from Challonge
            </Button>
          </div>

          <Show when={props.users().length === 0}>
            <p class="text-xs text-accent-yellow">
              I couldn't find any player data — import the tracker first on the{' '}
              <a href={trackerSettings ?? undefined} class={trackerSettings ? 'underline' : undefined}>Tracker page</a>, then refresh here.
            </p>
          </Show>

          <Show when={!props.aliasMapReady()}>
            <p class="text-xs text-accent-yellow">
              The community alias map isn't loaded, so I can only match names that look alike —
              someone entered as "Vorn" but tracked as "Брык" will come up empty. Sign in and
              refresh to use it.
            </p>
          </Show>

          <div class="max-h-96 overflow-y-auto border border-white/5 rounded-lg">
            <table class="w-full text-xs border-collapse">
              <thead class="sticky top-0 bg-bg-secondary">
                <tr class="text-[10px] text-text-muted uppercase tracking-wider border-b border-white/10">
                  <th class="py-2 px-3 text-left">Entrant</th>
                  <th class="py-2 px-2 text-right w-12">Seed</th>
                  <th class="py-2 px-2 text-left">Tracker match</th>
                  <th class="py-2 px-2 text-right w-20">Points</th>
                  <th class="py-2 px-2 text-left w-20">Status</th>
                  <th class="py-2 px-3 text-right w-32">Actions</th>
                </tr>
              </thead>
              <tbody class="divide-y divide-white/5">
                <For each={sortedRoster()}>
                  {({ participant, match }) => (
                    <>
                      <tr class={match?.sourceId ? '' : 'bg-accent-red/5'}>
                        <td class="py-1.5 px-3 text-text-primary font-medium">{participant.name}</td>
                        <td class="py-1.5 px-2 text-right font-mono tabular-nums text-text-muted">
                          {participant.seed}
                        </td>
                        <td class="py-1.5 px-2 text-text-secondary max-w-[220px]">
                          <Show
                            when={match?.displayName}
                            fallback={
                              <span class="text-[10px] text-text-muted italic">
                                {props.explainUnmatched(participant.name)}
                              </span>
                            }
                          >
                            <span class="truncate block">{match!.displayName}</span>
                          </Show>
                        </td>
                        <td class="py-1.5 px-2 text-right font-mono tabular-nums text-text-muted">
                          {match?.sourceId ? match.pointCount.toLocaleString('en-US') : '—'}
                        </td>
                        <td class="py-1.5 px-2">{match ? confidenceBadge(match) : null}</td>
                        <td class="py-1.5 px-3 text-right whitespace-nowrap">
                          <button
                            class="text-accent-blue hover:underline mr-2"
                            onClick={() => {
                              setEditing(editing() === participant.name ? null : participant.name);
                              setSearch('');
                            }}
                          >
                            {editing() === participant.name ? 'close' : 'change'}
                          </button>
                          <Show when={match?.sourceId}>
                            <button
                              class="text-text-muted hover:text-accent-red hover:underline"
                              title="Treat this player as having no tracker data"
                              onClick={() => props.onOverride(participant.name, null)}
                            >
                              clear
                            </button>
                          </Show>
                          <Show when={!match?.sourceId && match?.confidence === 'none'}>
                            <button
                              class="text-text-muted hover:text-text-primary hover:underline"
                              title="Retry the automatic match"
                              onClick={() => props.onOverride(participant.name, undefined)}
                            >
                              auto
                            </button>
                          </Show>
                        </td>
                      </tr>
                      <Show when={editing() === participant.name}>
                        <tr>
                          <td colspan={6} class="px-3 py-2 bg-bg-primary/50">
                            <input
                              type="text"
                              placeholder="Search tracker players…"
                              value={search()}
                              onInput={e => setSearch(e.currentTarget.value)}
                              class="w-full bg-bg-primary border border-white/10 rounded-lg px-2.5 py-1.5 text-xs
                                     text-text-primary placeholder:text-text-muted focus:outline-none
                                     focus:border-accent-blue/50 mb-1.5"
                            />
                            <div class="flex flex-wrap gap-1.5">
                              <For each={candidates()}>
                                {u => (
                                  <button
                                    class="px-2 py-1 rounded-md bg-bg-tertiary hover:bg-accent-blue/20
                                           text-text-secondary hover:text-text-primary text-xs transition-colors"
                                    onClick={() => {
                                      props.onOverride(participant.name, u.discord_id);
                                      setEditing(null);
                                    }}
                                  >
                                    {u.name}
                                    <span class="text-text-muted ml-1 font-mono">
                                      {u.pointCount.toLocaleString('en-US')}
                                    </span>
                                  </button>
                                )}
                              </For>
                              <Show when={search().trim() && candidates().length === 0}>
                                <span class="text-xs text-text-muted py-1">No players found.</span>
                              </Show>
                            </div>
                          </td>
                        </tr>
                      </Show>
                    </>
                  )}
                </For>
              </tbody>
            </table>
          </div>
          <p class="text-[10px] text-text-muted">
            Matching is fuzzy — Challonge names rarely line up with tracker handles perfectly, so
            double-check the fuzzy ones. "Alias" means the community alias map made the link, which
            is the only way two spellings with nothing in common can find each other. Anyone left
            unmatched is treated as having no coverage at all, which means they lose every match the
            model plays — if that's wrong, point them at the right tracker here. Overrides are saved
            in your browser and shared with the World Cup page.
          </p>
        </div>
      </Show>
    </div>
  );
}
