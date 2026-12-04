import { defineTool } from '@tpg-kit/shell';

// Star Pinpoint: parked, so it's routed but has no nav entry.
export default defineTool({
  id: 'star-pinpoint',
  title: 'Star Pinpoint',
  description: 'Where a night-sky photo was taken, from its stars.',
  routes: [{ path: '/analysis/stars', component: () => import('./StarPinpoint'), name: 'stars' }],
  status: 'parked',
});
