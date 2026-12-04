import { defineTool } from '@tpg-kit/shell';

// Line Heat, a one-off: unlisted.
export default defineTool({
  id: 'line-heat',
  title: 'Line Heat',
  description: "Where a lines TPG's lines go, over thousands of rounds drawn with the real generator.",
  routes: [{ path: '/analysis/lines', component: () => import('./LineHeat'), name: 'lines' }],
  status: 'unlisted',
});
