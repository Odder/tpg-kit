import { type Accessor, createMemo, createSignal, For, Show } from 'solid-js';
import type { User } from '@tpg-kit/import';
import type { PlayerMatch, WCData } from '@tpg-kit/worldcup';
import { Button } from '@tpg-kit/ui';
import { link } from '@tpg-kit/shell';
import { Badge, groupLetter } from './shared';

interface SetupPanelProps {
  data: Accessor<WCData | null>;
  users: Accessor<User[]>;
  playerMatches: Accessor<Map<string, PlayerMatch>>;
  iterations: Accessor<number>;
  setIterations: (n: number) => void;
  poolSize: Accessor<number>;
  setPoolSize: (n: number) => void;
  lotterySims: Accessor<number>;
  setLotterySims: (n: number) => void;
  onOverride: (wcName: string, sourceId: string | null | undefined) => void;
  onRefreshData: () => void;
  onRerun: () => void;
  busy: Accessor<boolean>;
}

const ITERATION_OPTIONS = [2000, 5000, 10000, 20000, 50000];
const POOL_OPTIONS = [5000, 10000, 20000, 40000];
const LOTTERY_OPTIONS = [10000, 30000, 100000];

/**
 * Collapsed by default: a one-line health summary. Expanded: data refresh,
 * forecast settings, and the full player → tracker mapping with overrides.
 */
export function SetupPanel(props: SetupPanelProps) {
  // The tracker's settings page (link(), D45's amendment); on a site without the tracker, null: the
  // words stay, in an <a> with neither href nor class, which shows as plain text.
  const trackerSettings = link('tracker:settings');
  const [expanded, setExpanded] = createSignal(false);
  const [editing, setEditing] = createSignal<string | null>(null);
  const [search, setSearch] = createSignal('');

  const matchedCount = createMemo(
    () => [...props.playerMatches().values()].filter(m => m.sourceId).length,
  );
  const totalCount = createMemo(() => props.playerMatches().size);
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

  const sortedMatches = createMemo(() => {
    const d = props.data();
    if (!d) return [];
    const matches = props.playerMatches();
    // Unmatched first — that's what needs attention.
    return d.players
      .map(p => ({ player: p, match: matches.get(p.name) }))
      .sort((a, b) => Number(!!a.match?.sourceId) - Number(!!b.match?.sourceId));
  });

  const confidenceBadge = (m: PlayerMatch) => {
    if (!m.sourceId) return <Badge color="red">no data</Badge>;
    if (m.confidence === 'exact') return <Badge color="green">exact</Badge>;
    if (m.confidence === 'manual') return <Badge color="blue">manual</Badge>;
    return <Badge color="yellow">fuzzy</Badge>;
  };

  return (
    <div class="bg-bg-secondary border border-white/10 rounded-xl overflow-hidden">
      {/* Summary row — always visible */}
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
            {props.iterations().toLocaleString('en-US')} tournaments ·{' '}
            {props.poolSize().toLocaleString('en-US')} land seeds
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
          {/* Controls */}
          <div class="flex flex-wrap items-end gap-3">
            <label class="text-xs text-text-secondary">
              <span class="block mb-1">Tournaments</span>
              <select
                value={props.iterations()}
                onChange={e => props.setIterations(parseInt(e.currentTarget.value, 10))}
                class="bg-bg-primary border border-white/10 rounded-lg px-2.5 py-1.5 text-sm text-text-primary
                       focus:outline-none focus:border-accent-blue/50"
              >
                <For each={ITERATION_OPTIONS}>
                  {n => <option value={n}>{n.toLocaleString('en-US')}</option>}
                </For>
              </select>
            </label>
            <label class="text-xs text-text-secondary">
              <span class="block mb-1">Land seeds</span>
              <select
                value={props.poolSize()}
                onChange={e => props.setPoolSize(parseInt(e.currentTarget.value, 10))}
                class="bg-bg-primary border border-white/10 rounded-lg px-2.5 py-1.5 text-sm text-text-primary
                       focus:outline-none focus:border-accent-blue/50"
              >
                <For each={POOL_OPTIONS}>
                  {n => <option value={n}>{n.toLocaleString('en-US')}</option>}
                </For>
              </select>
            </label>
            <label class="text-xs text-text-secondary" title="Tournament budget for the draw-luck lottery (re-randomized group draws)">
              <span class="block mb-1">Draw lottery</span>
              <select
                value={props.lotterySims()}
                onChange={e => props.setLotterySims(parseInt(e.currentTarget.value, 10))}
                class="bg-bg-primary border border-white/10 rounded-lg px-2.5 py-1.5 text-sm text-text-primary
                       focus:outline-none focus:border-accent-blue/50"
              >
                <For each={LOTTERY_OPTIONS}>
                  {n => <option value={n}>{n.toLocaleString('en-US')}</option>}
                </For>
              </select>
            </label>
            <Button size="sm" variant="secondary" onClick={props.onRefreshData} disabled={props.busy()}>
              Refresh live data
            </Button>
            <Button size="sm" onClick={props.onRerun} disabled={props.busy()}>
              Re-run forecast
            </Button>
          </div>

          <Show when={props.users().length === 0}>
            <p class="text-xs text-accent-yellow">
              I couldn't find any player data — import the tracker first on the{' '}
              <a href={trackerSettings ?? undefined} class={trackerSettings ? 'underline' : undefined}>Tracker page</a>, then refresh here.
            </p>
          </Show>

          {/* Matching table */}
          <div class="max-h-96 overflow-y-auto border border-white/5 rounded-lg">
            <table class="w-full text-xs border-collapse">
              <thead class="sticky top-0 bg-bg-secondary">
                <tr class="text-[10px] text-text-muted uppercase tracking-wider border-b border-white/10">
                  <th class="py-2 px-3 text-left">World Cup player</th>
                  <th class="py-2 px-2 text-left w-10">Grp</th>
                  <th class="py-2 px-2 text-left">Tracker match</th>
                  <th class="py-2 px-2 text-right w-20">Points</th>
                  <th class="py-2 px-2 text-left w-20">Status</th>
                  <th class="py-2 px-3 text-right w-32">Actions</th>
                </tr>
              </thead>
              <tbody class="divide-y divide-white/5">
                <For each={sortedMatches()}>
                  {({ player, match }) => (
                    <>
                      <tr class={match?.sourceId ? '' : 'bg-accent-red/5'}>
                        <td class="py-1.5 px-3 text-text-primary font-medium">{player.name}</td>
                        <td class="py-1.5 px-2 text-text-muted">{groupLetter(player.group)}</td>
                        <td class="py-1.5 px-2 text-text-secondary truncate max-w-[140px]">
                          {match?.displayName ?? '—'}
                        </td>
                        <td class="py-1.5 px-2 text-right font-mono tabular-nums text-text-muted">
                          {match?.sourceId ? match.pointCount.toLocaleString('en-US') : '—'}
                        </td>
                        <td class="py-1.5 px-2">{match ? confidenceBadge(match) : null}</td>
                        <td class="py-1.5 px-3 text-right whitespace-nowrap">
                          <button
                            class="text-accent-blue hover:underline mr-2"
                            onClick={() => {
                              setEditing(editing() === player.name ? null : player.name);
                              setSearch('');
                            }}
                          >
                            {editing() === player.name ? 'close' : 'change'}
                          </button>
                          <Show when={match?.sourceId}>
                            <button
                              class="text-text-muted hover:text-accent-red hover:underline"
                              title="Treat this player as having no tracker data"
                              onClick={() => props.onOverride(player.name, null)}
                            >
                              clear
                            </button>
                          </Show>
                          <Show when={!match?.sourceId && match?.confidence === 'none'}>
                            <button
                              class="text-text-muted hover:text-text-primary hover:underline"
                              title="Retry the automatic match"
                              onClick={() => props.onOverride(player.name, undefined)}
                            >
                              auto
                            </button>
                          </Show>
                        </td>
                      </tr>
                      <Show when={editing() === player.name}>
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
                                      props.onOverride(player.name, u.discord_id);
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
            Matching is fuzzy — Discord names rarely line up with tracker handles perfectly, so
            double-check the fuzzy ones. Overrides are saved in your browser.
          </p>
        </div>
      </Show>
    </div>
  );
}
