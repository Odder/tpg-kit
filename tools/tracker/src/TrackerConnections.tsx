// Tracker · Connections — six degrees of TPG. Two players are linked when
// they've each guessed within N metres of the same spot; the page finds the
// shortest chain between any two players, the islands the community splits
// into, the furthest-apart pairs, and the people who hold it all together.
// Everything is computed live from the tracker data in this browser.

import { createEffect, createSignal, Match, on, onMount, Show, Switch } from 'solid-js';
import { A, useSearchParams } from '@solidjs/router';
import { Card, Tabs, CollapsibleSidebar } from '@tpg-kit/ui';
import { installedSite } from '@tpg-kit/shell';
import { usePageTitle } from '@tpg-kit/solid';
import { initTracker, trackerReady } from '@tpg-kit/shell/tracker';
import { ConnectionsContext, createConnections, MIN_WITHIN, MAX_WITHIN, MAX_MIN_POINTS, type View } from './connections/state';
import { WithinCard } from './connections/WithinCard';
import { PathPanel } from './connections/PathPanel';
import { IslandsPanel } from './connections/IslandsPanel';
import { LongestPanel } from './connections/LongestPanel';
import { ConnectorsPanel } from './connections/ConnectorsPanel';
import { ConnectionsMap } from './connections/ConnectionsMap';
import { NetworkView } from './connections/NetworkView';
import { PlayersCard } from './connections/PlayersCard';

const TABS: { id: View; label: string }[] = [
  { id: 'path', label: 'Path' },
  { id: 'islands', label: 'Islands' },
  { id: 'longest', label: 'Longest' },
  { id: 'connectors', label: 'Connectors' },
];
const VIEWS = new Set<string>(TABS.map(t => t.id));

type Workspace = 'map' | 'network';
const WORKSPACE_KEY = 'tpg_connections_workspace';

export function TrackerConnections() {
  usePageTitle('Tracker · Connections', installedSite().name);
  onMount(() => { void initTracker(); });
  const c = createConnections();
  /** Something to build a graph from: the tracker, or a list of your own. */
  const ready = () => trackerReady() || c.roster.scope() === 'custom';

  const [workspace, setWorkspaceRaw] = createSignal<Workspace>(
    (() => { try { return localStorage.getItem(WORKSPACE_KEY) === 'network' ? 'network' : 'map'; } catch { return 'map'; } })()
  );
  const setWorkspace = (w: Workspace) => {
    setWorkspaceRaw(w);
    try { localStorage.setItem(WORKSPACE_KEY, w); } catch {}
  };

  // ─── URL ⇄ state (shareable: ?within=100&min=10&from=a&to=b&view=path) ───
  const [params, setParams] = useSearchParams();
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
  // The graph's two knobs apply at once, before anyone is looked up — who's in
  // depends on the minimum.
  const within = Number(one(params.within));
  if (within >= MIN_WITHIN && within <= MAX_WITHIN) c.setWithin(within);
  const min = Number(one(params.min));
  if (one(params.min) && min >= 1 && min <= MAX_MIN_POINTS) c.setMinPoints(min);
  let hydrated = false;
  createEffect(on(c.people, people => {
    if (!people || hydrated) return;
    hydrated = true;
    const view = one(params.view);
    if (view && VIEWS.has(view)) c.setView(view as View);
    const from = people.byHandle.get(one(params.from) ?? '');
    const to = people.byHandle.get(one(params.to) ?? '');
    if (from !== undefined) c.setFrom(from);
    if (to !== undefined) c.setTo(to);
  }));
  createEffect(() => {
    const people = c.people();
    const view = c.view(), from = c.from(), to = c.to(), within = c.within(), min = c.minPoints();
    if (!people || !hydrated) return;
    setParams({
      view: view === 'path' ? undefined : view,
      within,
      min,
      from: from !== null ? people.keys[from] : undefined,
      to: to !== null ? people.keys[to] : undefined,
    }, { replace: true });
  });

  return (
    <ConnectionsContext.Provider value={c}>
      <div class="h-full flex">
        <CollapsibleSidebar storageKey="tracker-connections">
          <div class="px-4 py-3 space-y-2">
            <Show when={!trackerReady() && c.roster.scope() === 'all'}>
              <Card title="Connections">
                <p class="text-sm text-text-muted">
                  This works off the tracker data, and there's none in this browser yet — or build your own list of
                  players below.
                </p>
                <A
                  href="/tracker/settings"
                  class="inline-block mt-3 px-3 py-1.5 rounded-lg text-xs font-medium bg-accent-purple hover:bg-accent-purple/80 text-white transition-colors"
                >
                  Go to import settings
                </A>
              </Card>
            </Show>

            <Show when={ready()}>
              <WithinCard />
            </Show>
            <PlayersCard />
            <Show when={ready()}>
              <Show
                when={!c.people() || c.people()!.count >= 2}
                fallback={
                  <p class="px-1 text-xs text-text-muted">
                    {c.roster.scope() === 'custom'
                      ? 'Add at least two players with guesses to your list to see how they connect.'
                      : `Hardly anyone has ${c.minPoints()} points — lower the minimum to bring players back in.`}
                  </p>
                }
              >
                <Tabs tabs={TABS} activeTab={c.view()} onTabChange={id => c.setView(id as View)} size="sm" />
                <Switch>
                  <Match when={c.view() === 'path'}><PathPanel /></Match>
                  <Match when={c.view() === 'islands'}><IslandsPanel /></Match>
                  <Match when={c.view() === 'longest'}><LongestPanel /></Match>
                  <Match when={c.view() === 'connectors'}><ConnectorsPanel /></Match>
                </Switch>
              </Show>
            </Show>
          </div>
        </CollapsibleSidebar>

        <div class="flex-1 relative">
          <Show when={workspace() === 'map'} fallback={<NetworkView />}>
            <ConnectionsMap />
          </Show>

          <div class="absolute top-14 md:top-3 left-1/2 -translate-x-1/2 z-10 flex items-center gap-1 p-1 rounded-lg bg-bg-secondary/90 border border-white/10">
            {(['map', 'network'] as const).map(w => (
              <button
                class={`px-3 py-1 rounded-md text-xs font-medium transition-colors ${
                  workspace() === w ? 'bg-accent-purple/80 text-white' : 'text-text-secondary hover:text-text-primary'
                }`}
                onClick={() => setWorkspace(w)}
              >
                {w === 'map' ? 'Map' : 'Network'}
              </button>
            ))}
          </div>

          <Show when={ready() && (c.people()?.count ?? 0) >= 2 && c.view() === 'path' && c.from() === null}>
            <div class="absolute bottom-6 left-1/2 -translate-x-1/2 pointer-events-none z-10">
              <div class="bg-bg-secondary/85 border border-white/10 rounded-lg px-3 py-1.5">
                <p class="text-xs text-text-muted">Click a player to start a chain, then another to finish it.</p>
              </div>
            </div>
          </Show>
        </div>
      </div>
    </ConnectionsContext.Provider>
  );
}

export default TrackerConnections;
