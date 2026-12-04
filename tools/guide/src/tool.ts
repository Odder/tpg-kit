import { defineTool } from '@tpg-kit/shell';

// The Guide: unlisted (no nav entry; the pages link to it).
export default defineTool({
  id: 'guide',
  title: 'Guide',
  description: 'How to use the tools: a quick start, then the features one by one.',
  routes: [{ path: '/guide', component: () => import('./Guide'), name: 'guide' }],
  status: 'unlisted',
});
