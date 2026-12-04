import { defineTool } from '@tpg-kit/shell';

// Pinpoint: Analysis → "Pinpoint", a beta tool, so its nav entry says "Beta". /pinpoint is its URL
// from before Analysis. Its Storage tab rule sits at order 150.
export default defineTool({
  id: 'pinpoint',
  title: 'Pinpoint',
  description: 'Where a photo was taken, from its landmarks.',
  section: 'analysis',
  routes: [{ path: '/analysis/pinpoint', component: () => import('./Pinpoint'), nav: { label: 'Pinpoint' }, name: 'pinpoint' }],
  redirects: { '/pinpoint': '/analysis/pinpoint' },
  status: 'beta',
  storage: [
    {
      id: 'pinpoint',
      order: 150,
      label: 'Pinpoint',
      description: 'Saved camera/lens presets and per-camera lens calibrations (FOV, distortion).',
      reclaimable: false,
      test: (k) => k.startsWith('tpg_pinpoint_'),
    },
  ],
});
