import { defineTool } from '@tpg-kit/shell';

// The Tracker section. The section lands on Settings (the site's nav, defaultPath): that's where you
// import, the prerequisite for the rest. /poc/explorer is the Explorer's trial URL. "settings" is the
// route the widgets link to (`tracker:settings`, D45's amendment). Its Storage tab rule sits at
// order 130.
export default defineTool({
  id: 'tracker',
  title: 'Tracker',
  description: 'Imports the community trackers, then explores every tracked submission, the connections, game states and aliases.',
  section: 'tracker',
  routes: [
    { path: '/tracker/explore', component: () => import('./TrackerExplorer'), nav: { label: 'Explore' }, name: 'explore' },
    { path: '/tracker/connections', component: () => import('./TrackerConnections'), nav: { label: 'Connections' }, name: 'connections' },
    { path: '/tracker/game', component: () => import('./TrackerGameState'), nav: { label: 'Game State' }, name: 'game' },
    { path: '/tracker/aliases', component: () => import('./TrackerAliases'), nav: { label: 'Aliases' }, name: 'aliases' },
    { path: '/tracker/settings', component: () => import('./TrackerSettings'), nav: { label: 'Settings' }, name: 'settings' },
  ],
  redirects: {
    '/tracker': '/tracker/settings',
    '/poc/explorer': '/tracker/explore',
  },
  status: 'stable',
  storage: [
    {
      id: 'connections',
      order: 130,
      label: 'Tracker connections',
      description: 'Your own list of players, plus the radius, minimum points and view for the Connections page.',
      reclaimable: false,
      test: (k) => k.startsWith('tpg_connections_'),
    },
  ],
});
