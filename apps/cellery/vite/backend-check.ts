// A Worker build (src/backend.ts: `--mode preview` or `--mode production-worker`) needs its Worker's
// address (site.meta.ts's `workers`). While one isn't known yet (the preview's comes with its first
// deploy), that build refuses to start rather than make a site that can't reach its backend.
import type { Plugin } from 'vite';
import { backendMode } from '../src/backend';
import { SITE_META } from '../src/site.meta';

/** Why a build in `mode` can't be made, or null. */
export function backendProblem(mode: string, workers = SITE_META.workers): string | null {
  const backend = backendMode(mode);
  if (backend === 'mock') return null;
  return workers[backend] ? null : `a ${backend} build needs the ${backend} Worker's address (site.meta.ts workers.${backend})`;
}

export function backendCheck(mode: string): Plugin {
  return {
    name: 'tpg-backend-check',
    apply: 'build',
    buildStart() {
      const problem = backendProblem(mode);
      if (problem) this.error(problem);
    },
  };
}
