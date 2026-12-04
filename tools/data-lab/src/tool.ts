import { defineTool } from '@tpg-kit/shell';

// The Data Lab: unlisted.
export default defineTool({
  id: 'data-lab',
  title: 'Data Lab',
  description: 'A fairness audit of the official rounds: is the draw random?',
  routes: [{ path: '/labs/data', component: () => import('./DataLab'), name: 'data' }],
  status: 'unlisted',
});
