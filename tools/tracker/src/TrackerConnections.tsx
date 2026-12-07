// Tracker · Connections — six degrees of TPG. Two players are linked when
// they've each guessed within N metres of the same spot; the page finds the
// shortest chain between any two players, the islands the community splits
// into, the furthest-apart pairs, and the people who hold it all together.
// Everything is computed live from the tracker data in this browser.

import { createEffect, createSignal, Match, onSettled, Show, Switch, untrack } from 'solid-js';
import { useSearchParams } from '@solidjs/router';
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
  onSettled(() => { void initTracker(); });

  // ─── URL ⇄ state (shareable: ?within=100&min=10&from=a&to=b&view=path) ───
  const [params, setParams] = useSearchParams();
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
  // The link the page was opened with, read once and never followed: from here on the page's own
  // state is what's true, and it is written to the URL, never read back from it.
  const link = untrack(() => ({ within: Number(one(params.within)), min: one(params.min), view: one(params.view), from: one(params.from), to: one(params.to) }));
  // The graph's two knobs apply at once, before anyone is looked up — who's in
  // depends on the minimum.
  const c = createConnections({
    within: link.within >= MIN_WITHIN && link.within <= MAX_WITHIN ? link.within : undefined,
    minPoints: link.min && Number(link.min) >= 1 && Number(link.min) <= MAX_MIN_POINTS ? Number(link.min) : undefined,
  });
  /** Something to build a graph from: the tracker, or a list of your own. */
  const ready = () => trackerReady() || c.roster.scope() === 'custom';

  const [workspace, setWorkspaceRaw] = createSignal<Workspace>(
    (() => { try { return localStorage.getItem(WORKSPACE_KEY) === 'network' ? 'network' : 'map'; } catch { return 'map'; } })()
  );
  const setWorkspace = (w: Workspace) => {
    setWorkspaceRaw(w);
    try { localStorage.setItem(WORKSPACE_KEY, w); } catch {}
  };

  // The link's view and its two players are taken up once, with the first people there are to look
  // them up in. The URL is written only from then on (`opened`, read where the effect below
  // tracks it): written sooner, the page's empty start would go over the link's players.
  //
  // `taken` is that once, for the effect that takes the link up: a plain variable, as that effect is
  // also the one that sets `opened`, and an effect that followed what it writes would run a second
  // time for its own write. Once taken, it stops following the people too.
  let taken = false;
  const [opened, setOpened] = createSignal(false);
  createEffect(
    () => (taken ? null : c.people()),
    people => {
      if (!people || taken) return;
      taken = true;
      if (link.view && VIEWS.has(link.view)) c.setView(link.view as View);
      const from = people.byHandle.get(link.from ?? '');
      const to = people.byHandle.get(link.to ?? '');
      if (from !== undefined) c.setFrom(from);
      if (to !== undefined) c.setTo(to);
      setOpened(true);
    },
  );
  createEffect(
    () => {
      const people = c.people();
      if (!people || !opened()) return null;
      const view = c.view(), from = c.from(), to = c.to();
      return {
        view: view === 'path' ? undefined : view,
        within: c.within(),
        min: c.minPoints(),
        from: from !== null ? people.keys[from] : undefined,
        to: to !== null ? people.keys[to] : undefined,
      };
    },
    next => {
      if (next) setParams(next, { replace: true });
    },
  );

  return (
    <ConnectionsContext value={c}>
      <div class="h-full flex">
        <CollapsibleSidebar storageKey="tracker-connections">
          <div class="px-4 py-3 space-y-2">
            <Show when={!trackerReady() && c.roster.scope() === 'all'}>
              <Card title="Connections">
                <p class="text-sm text-text-muted">
                  This works off the tracker data, and there's none in this browser yet — or build your own list of
                  players below.
                </p>
                <a
                  href="/tracker/settings"
                  class="inline-block mt-3 px-3 py-1.5 rounded-lg text-xs font-medium bg-accent-purple hover:bg-accent-purple/80 text-white transition-colors"
                >
                  Go to import settings
                </a>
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
    </ConnectionsContext>
  );
}

export default TrackerConnections;
