import { defineTool } from '@tpg-kit/shell';

// The Fair Draw verifier: standalone (no nav) and unlisted, reached by a draw's ?c= link. It stays
// live with the fairDraw flag
// off: published boards depend on it (the flag gates making new draws, not honouring old ones).
export default defineTool({
  id: 'verify',
  title: 'Verify',
  description: "Checks that a Fair Draw round was drawn as its contract committed, from drand's public randomness.",
  routes: [{ path: '/verify', component: () => import('./Verify'), standalone: true, name: 'verify' }],
  status: 'unlisted',
});
