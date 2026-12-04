import { defineTool } from '@tpg-kit/shell';

// The public leaderboard: standalone (no nav) and unlisted, reached by a board's link. The optional
// :tab makes each tab
// linkable and history-navigable; :sub is a tab's sub-state (/map/full, the expanded map).
export default defineTool({
  id: 'boards',
  title: 'Leaderboard',
  description: "A published competition's public board, with its rounds, players, map and scoring.",
  routes: [{ path: '/leaderboard/:slug/:tab?/:sub?', component: () => import('./Leaderboard'), standalone: true, name: 'board' }],
  status: 'unlisted',
});
