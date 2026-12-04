import { defineTool } from '@tpg-kit/shell';

// Two tools in one package (D59): Proximity, with the classic pages it replaced, and the Hashed TPG,
// which is Proximity's Closest scored on hashes and uses four of its pieces.
//
// Proximity: the site's home and the Analysis section's default page. The classic Closest and Midpoint
// pages stay at their URLs, which published links point at, under the section's Classic menu; Contours
// is unlisted. /analysis, /labs/analysis and /poc/closest are its older URLs (shares sent then carry
// ?s=). start() restores the polygon filter and the KML overlay; its module loads on its own, so the
// stores stay out of the site's first chunk. The nav's Share button opens ShareModal on a page that has
// no share of its own (Analysis has its own).

const proximity = defineTool({
  id: 'proximity',
  title: 'Proximity',
  description: 'Closest and Midpoint on one map, with named setups, and the classic pages they replaced.',
  section: 'analysis',
  routes: [
    { path: '/analysis/proximity', component: () => import('./Analysis'), nav: { label: 'Proximity' }, name: 'analysis' },
    { path: '/closest/single', component: () => import('./Closest'), nav: { label: 'Closest · Single', classic: true }, name: 'closest-single' },
    { path: '/closest/multi', component: () => import('./Closest'), nav: { label: 'Closest · Multi', classic: true }, name: 'closest-multi' },
    { path: '/closest/group', component: () => import('./Closest'), nav: { label: 'Closest · Group', classic: true }, name: 'closest-group' },
    { path: '/midpoint/single', component: () => import('./MidpointSingle'), nav: { label: 'Midpoint · Single', classic: true }, name: 'midpoint-single' },
    { path: '/midpoint/multi', component: () => import('./MidpointMulti'), nav: { label: 'Midpoint · Multi', classic: true }, name: 'midpoint-multi' },
    { path: '/midpoint/cities', component: () => import('./MidpointCities'), nav: { label: 'Midpoint · Cities', classic: true }, name: 'midpoint-cities' },
    { path: '/midpoint/egg', component: () => import('./MidpointEgg'), nav: { label: 'Midpoint · Egg', classic: true }, name: 'midpoint-egg' },
    { path: '/midpoint/contours', component: () => import('./MidpointContours'), name: 'midpoint-contours' },
  ],
  redirects: {
    '/analysis': '/analysis/proximity',
    '/labs/analysis': '/analysis/proximity',
    '/poc/closest': '/analysis/proximity',
    '/midpoint/tools': '/midpoint/single',
  },
  status: 'stable',
  slots: { shareFallback: () => import('./ShareModal') },
  storage: [
    {
      // Before 'targets' and 'layout': the lab's per-setup target keys and
      // picker selections would otherwise scatter across those buckets.
      id: 'labs-analysis',
      order: 30,
      label: 'Analysis Lab',
      description: 'Your Analysis Lab setups — targets, rules, dataset picks and uploaded CSVs per setup. Rosters live in IndexedDB.',
      reclaimable: false,
      test: (k) => k.startsWith('tpg_labs_analysis') || k.startsWith('tpg_selection_labs_analysis') || k.startsWith('tpg_csv_labs_analysis'),
    },
    {
      id: 'closest',
      order: 70,
      label: 'Closest players & groups',
      description: 'Imported players, groups and antipode settings for the Closest tools.',
      reclaimable: false,
      test: (k) => k.startsWith('tpg_closest_players') || k.startsWith('tpg_closest_groups') || k === 'tpg_closest_my_group' || k === 'tpg_closest_antipode',
    },
    {
      id: 'midpoint',
      order: 80,
      label: 'Midpoint analysis',
      description: 'Team comparisons, list names, layer and contour settings for the Midpoint tools.',
      reclaimable: false,
      test: (k) =>
        k === 'tpg_compare_teams' ||
        k === 'tpg_list_a_name' ||
        k === 'tpg_list_b_name' ||
        k.startsWith('tpg_midpoint_') ||
        k.startsWith('analysis_') ||
        k.startsWith('contours_') ||
        k.startsWith('egg_'),
    },
  ],
  start: () => import('./start').then((m) => m.start()),
});

// The Hashed TPG, a one-off: unlisted, direct link only.
const hash = defineTool({
  id: 'hash',
  title: 'Hashed TPG',
  description: "Proximity's Closest, scored on where each submission's hash lands.",
  routes: [{ path: '/analysis/hash', component: () => import('./HashProximity'), name: 'hash' }],
  status: 'unlisted',
});

export default [proximity, hash];
