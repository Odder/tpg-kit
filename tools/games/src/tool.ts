import { defineTool } from '@tpg-kit/shell';

// The Games section, one page in the nav. /games/mine is the same overview, filtered to the signed-in
// user's games and boards. The Season Explorer of the finished mystery-gauntlet season and its stats
// are unlisted, at static URLs (so they beat /games/:id). The params are :id (D60): `games:game` and
// `games:player` are the routes the widgets link to with `{ id }` (D45's amendment). /admin
// moderates the games directory (unlisted, Worker-gated).
export default defineTool({
  id: 'games',
  title: 'Games',
  description: 'The official TPG games and the community boards, by game, season and player.',
  section: 'games',
  routes: [
    { path: '/games', component: () => import('./GamesOverview'), nav: { label: 'Overview' }, name: 'overview' },
    { path: '/games/mine', component: () => import('./GamesOverview'), name: 'mine' },
    { path: '/games/players/:id', component: () => import('./PlayerPage'), name: 'player' },
    { path: '/games/mystery-gauntlet-season-1', component: () => import('./SeasonExplorerPage'), name: 'season-explorer' },
    { path: '/games/mystery-gauntlet-season-1/stats', component: () => import('./SeasonStatsPage'), name: 'season-stats' },
    { path: '/games/:id', component: () => import('./GamePage'), name: 'game' },
    { path: '/games/:id/seasons/:season', component: () => import('./SeasonPage'), name: 'season' },
    { path: '/admin', component: () => import('./Admin'), name: 'admin' },
  ],
  status: 'stable',
});
