import { defineTool } from '@tpg-kit/shell';

// Unlisted: routed, never in the nav. Every page loads lazily, so a site that lists the gallery
// carries the entries (and the mocks they use) only in the gallery's own chunks.
export default defineTool({
  id: 'gallery',
  title: 'Gallery',
  description: 'Every component of the kit in each of its states, at desktop and phone width.',
  routes: [
    { path: '/gallery', component: () => import('./GalleryIndex'), name: 'index' },
    { path: '/gallery/:pkg/:entry', component: () => import('./GalleryEntryPage'), name: 'entry' },
    // One state alone in its own document: what the entry pages' iframes show and the browser run shoots.
    { path: '/gallery/:pkg/:entry/:state', component: () => import('./GallerySolo'), standalone: true, name: 'state' },
  ],
  status: 'unlisted',
});
