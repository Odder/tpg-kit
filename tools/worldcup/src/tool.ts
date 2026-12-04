import { defineTool } from '@tpg-kit/shell';

// Two tools in one package (D59): the World Cup and the TPG Tournament share their pages' pieces
// (worldcup/shared.tsx, ImportGate.tsx and worldcup.css), and D11 keeps tools from importing each
// other. Both are unlisted (no nav entry). Their Storage tab rules sit at orders 100 and 110.

const worldcup = defineTool({
  id: 'worldcup',
  title: 'World Cup',
  description: 'A live forecast for the TPG World Cup: the groups, the knockout and their odds.',
  routes: [{ path: '/closest/worldcup', component: () => import('./WorldCup'), name: 'worldcup' }],
  status: 'unlisted',
  storage: [
    {
      id: 'worldcup',
      order: 100,
      label: 'World Cup',
      description: 'World Cup simulation settings and player overrides.',
      reclaimable: false,
      test: (k) => k.startsWith('tpg_wc_'),
    },
  ],
});

const tournament = defineTool({
  id: 'tournament',
  title: 'Tournament',
  // ?t=<challonge-slug> picks the season.
  description: "The TPG Tournament's single-elimination bracket, read off Challonge and solved exactly.",
  routes: [{ path: '/closest/tournament', component: () => import('./Tournament'), name: 'tournament' }],
  status: 'unlisted',
  storage: [
    {
      id: 'tournament',
      order: 110,
      label: 'Tournament',
      description: 'Which season the bracket page opens on, and its analysis settings.',
      reclaimable: false,
      test: (k) => k.startsWith('tpg_tt_'),
    },
  ],
});

export default [worldcup, tournament];
