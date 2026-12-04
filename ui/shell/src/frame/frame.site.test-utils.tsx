// The site the frame runs in for the equivalence cases: the recorded nav as a site config (D47):
// its sections' ids, labels, colours, icons and default paths, and the Classic menu's tooltip as the
// analysis section's classicTitle. The tools give the recorded pages in their order, each its label:
// Pinpoint is a beta tool, so its badge is the registry's "Beta"; the classic pages are one tool
// marked `classic`; My CSV requires a sign-in; the host tool requires one for every page, and so does
// its section.
//
// The slots stand for another tool's component: the host's sub-nav control and its backup line,
// proximity's share fallback, csv's "My CSV" link. The placeholders are frame.stubs.test-utils.tsx's,
// and the backup line is the host's status line over a backup status's two signals.
import type { NavSection, SiteConfig, ToolManifest, ToolRoute } from '../types';
import { createSignal, Show } from 'solid-js';
import { FRAME_SERVERS, HostContextMenuStub, ShareModalStub } from './frame.stubs.test-utils';

/** The host's backup status. */
export type BackupStatus = 'idle' | 'syncing' | 'ok' | 'error';
const [backupStatus, setBackupStatus] = createSignal<BackupStatus>('idle');
const [lastBackupAt, setLastBackupAt] = createSignal<number | null>(null);
export { setBackupStatus, setLastBackupAt };

function formatAgo(ms: number): string {
  const delta = Date.now() - ms;
  if (delta < 60_000) return 'just now';
  const min = Math.floor(delta / 60_000);
  if (min < 60) return `${min} min ago`;
  const hr = Math.floor(min / 60);
  return hr < 24 ? `${hr}h ago` : `${Math.floor(hr / 24)}d ago`;
}

/** The host's userMenu status line: the backup line, as recorded. */
export function HostBackupStatus() {
  return (
    <Show when={backupStatus() !== 'idle'}>
      <div class="px-2 pt-2 flex items-center gap-1.5 text-[11px] text-text-muted">
        <span
          class={`w-1.5 h-1.5 rounded-full flex-shrink-0 ${
            backupStatus() === 'error' ? 'bg-accent-red' : backupStatus() === 'syncing' ? 'bg-accent-blue animate-pulse' : 'bg-accent-green'
          }`}
        />
        {backupStatus() === 'error'
          ? 'Cloud backup failing — will retry'
          : backupStatus() === 'syncing'
            ? 'Backing up…'
            : lastBackupAt()
              ? `Cloud backup: ${formatAgo(lastBackupAt()!)}`
              : 'Cloud backup: up to date'}
      </div>
    </Show>
  );
}

/** A page: its path, so a frame shows where the router is. */
const page = () => Promise.resolve({ default: () => <p data-page="">a page</p> });
const routes = (pages: [path: string, label: string, extra?: Partial<ToolRoute>][]): ToolRoute[] =>
  pages.map(([path, label, extra]) => ({ path, component: page, nav: { label }, ...extra }));
const lazyOf =
  <T,>(component: T) =>
  () =>
    Promise.resolve({ default: component });

/** The recorded nav's sections, in order. */
export const FRAME_SECTIONS: NavSection[] = [
  {
    id: 'analysis',
    label: 'Analysis',
    color: 'accent-blue',
    icon: 'M17.657 16.657L13.414 20.9a1.998 1.998 0 01-2.827 0l-4.244-4.243a8 8 0 1111.314 0z',
    defaultPath: '/analysis/proximity',
    classicTitle: 'The previous Closest & Midpoint pages, kept as they were',
  },
  {
    id: 'csv',
    label: 'CSV',
    color: 'accent-green',
    icon: 'M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z',
  },
  {
    id: 'tracker',
    label: 'Tracker',
    color: 'accent-purple',
    icon: 'M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z',
    defaultPath: '/tracker/settings',
  },
  {
    id: 'games',
    label: 'Games',
    color: 'accent-yellow',
    icon: 'M16.5 18.75h-9m9 0a3 3 0 013 3h-15a3 3 0 013-3m9 0v-3.375c0-.621-.503-1.125-1.125-1.125h-.871M7.5 18.75v-3.375c0-.621.504-1.125 1.125-1.125h.872m5.007 0H9.497m5.007 0a7.454 7.454 0 01-.982-3.172M9.497 14.25a7.454 7.454 0 00.981-3.172M5.25 4.236c-.982.143-1.954.317-2.916.52A6.003 6.003 0 007.73 9.728M5.25 4.236V4.5c0 2.108.966 3.99 2.48 5.228M5.25 4.236V2.721C7.456 2.41 9.71 2.25 12 2.25c2.291 0 4.545.16 6.75.47v1.516M7.73 9.728a6.726 6.726 0 002.748 1.35m8.272-6.842V4.5c0 2.108-.966 3.99-2.48 5.228m2.48-5.492a46.32 46.32 0 012.916.52 6.003 6.003 0 01-5.395 4.972m0 0a6.726 6.726 0 01-2.749 1.35m0 0a6.772 6.772 0 01-3.044 0',
  },
  {
    id: 'host',
    label: 'Host',
    color: 'accent-red',
    icon: 'M11 5.882V19.24a1.76 1.76 0 01-3.417.592l-2.147-6.15M18 13a3 3 0 100-6M5.436 13.683A4.001 4.001 0 017 6h1.832c4.1 0 7.625-1.234 9.168-3v14c-1.543-1.766-5.067-3-9.168-3H7a3.988 3.988 0 01-1.564-.317z',
    requiresAuth: true,
  },
];

const tool = (m: Omit<ToolManifest, 'description' | 'status'> & Partial<Pick<ToolManifest, 'status'>>): ToolManifest => ({
  description: `The ${m.title} pages.`,
  status: 'stable',
  ...m,
});

/** The recorded nav's pages, as tools. */
export const FRAME_TOOLS: ToolManifest[] = [
  tool({
    id: 'proximity',
    title: 'Proximity',
    section: 'analysis',
    routes: routes([['/analysis/proximity', 'Proximity']]),
    slots: { shareFallback: lazyOf(ShareModalStub) },
  }),
  tool({ id: 'pinpoint', title: 'Pinpoint', section: 'analysis', status: 'beta', routes: routes([['/analysis/pinpoint', 'Pinpoint']]) }),
  tool({
    id: 'classic',
    title: 'Classic',
    section: 'analysis',
    classic: true,
    routes: routes([
      ['/closest/single', 'Closest · Single'],
      ['/closest/multi', 'Closest · Multi'],
      ['/closest/group', 'Closest · Group'],
      ['/midpoint/single', 'Midpoint · Single'],
      ['/midpoint/multi', 'Midpoint · Multi'],
      ['/midpoint/cities', 'Midpoint · Cities'],
      ['/midpoint/egg', 'Midpoint · Egg'],
    ]),
  }),
  tool({
    id: 'csv',
    title: 'CSV',
    section: 'csv',
    routes: routes([
      ['/csv/editor', 'Editor'],
      ['/csv/mine', 'My CSV', { requiresAuth: true, name: 'mine' }],
      ['/csv/community', 'Community'],
    ]),
    slots: { userMenu: { links: [{ label: 'My CSV', path: '/csv/mine' }] } },
  }),
  tool({
    id: 'tracker',
    title: 'Tracker',
    section: 'tracker',
    routes: routes([
      ['/tracker/explore', 'Explore'],
      ['/tracker/connections', 'Connections'],
      ['/tracker/game', 'Game State'],
      ['/tracker/aliases', 'Aliases'],
      ['/tracker/settings', 'Settings'],
    ]),
  }),
  tool({ id: 'games', title: 'Games', section: 'games', routes: routes([['/games', 'Overview']]) }),
  tool({
    id: 'host',
    title: 'Host',
    section: 'host',
    requiresAuth: true,
    routes: routes([
      ['/host/setup', 'Setup'],
      ['/host/generators', 'Generators'],
      ['/host/round', 'Round'],
      ['/host/communications', 'Communications'],
      ['/host/submissions', 'Submissions'],
      ['/host/leaderboard', 'Leaderboard'],
      ['/host/scoreboard', 'Standings'],
      ['/host/configurations', 'Contexts'],
    ]),
    slots: { subNav: lazyOf(HostContextMenuStub), userMenu: { status: HostBackupStatus } },
  }),
];

/** The worker the cases' sign-in never reaches (fetch is the cases' fake), and the client id they use. */
export const FRAME_WORKER = 'https://api.example.invalid';
export const FRAME_CLIENT_ID = 'test-client-id';

/** The site on the Worker (its real backend), or on the mock (as in dev). */
export function frameSite(backend: 'worker' | 'mock'): SiteConfig {
  return {
    name: "Cellery's TPG Tools",
    shortName: 'TPG Tools',
    logo: '/favicon.svg',
    description: 'The old site, for the frame’s cases.',
    home: '/analysis/proximity',
    auth: { home: '/csv/mine' },
    nav: FRAME_SECTIONS,
    tools: FRAME_TOOLS,
    servers: FRAME_SERVERS,
    backend: backend === 'worker' ? { kind: 'worker', url: FRAME_WORKER, discordClientId: FRAME_CLIENT_ID } : { kind: 'mock' },
  };
}
