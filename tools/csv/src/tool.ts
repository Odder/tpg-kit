import { defineTool } from '@tpg-kit/shell';

// The CSV section. My CSV is for signed-in users (the nav hides it when signed out), and the user
// chip's menu links to it. "editor" and
// "community" (a community CSV, `{ id }`) are the routes the widgets link to (`csv:editor`,
// `csv:community`, D45's amendment). /editor and /poc/csv are the editor's older URLs.
export default defineTool({
  id: 'csv',
  title: 'CSV',
  description: "Your datasets: the editor, your published CSV and the community's.",
  section: 'csv',
  routes: [
    { path: '/csv/editor', component: () => import('./CsvEditor'), nav: { label: 'Editor' }, name: 'editor' },
    { path: '/csv/mine', component: () => import('./MyCsv'), nav: { label: 'My CSV' }, requiresAuth: true, name: 'mine' },
    { path: '/csv/community', component: () => import('./CommunityLibrary'), nav: { label: 'Community' }, name: 'library' },
    { path: '/csv/community/:id', component: () => import('./CommunityCsvDetail'), name: 'community' },
  ],
  redirects: {
    '/editor': '/csv/editor',
    '/poc/csv': '/csv/editor',
  },
  status: 'stable',
  slots: { userMenu: { links: [{ label: 'My CSV', path: '/csv/mine' }] } },
});
