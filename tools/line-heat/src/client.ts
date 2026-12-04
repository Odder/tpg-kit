// Line Heat's compute client (D37, D60: a tool writes its own Worker entries): one client for the
// page, around this tool's Worker (./line-heat.worker.ts), made as an ES-module Worker for each one a
// run spawns. Each Worker is told the site's data folder first (line-heat.worker.ts says why). A run
// uses one Worker fewer than the device's cores (navigator.hardwareConcurrency), read at its start.
// The page imports runLineHeat from here.
import { installedSite } from '@tpg-kit/shell';
import { createLineHeatClient, type LineHeatWorker } from '@tpg-kit/line-heat';
import type { LineHeatInstall } from './line-heat.worker';

export type { HeatRun } from '@tpg-kit/line-heat';

function spawn(): LineHeatWorker {
  const worker = new Worker(new URL('./line-heat.worker.ts', import.meta.url), { type: 'module' });
  const install: LineHeatInstall = { type: 'install', dataUrl: installedSite().platform?.dataUrl ?? null };
  worker.postMessage(install);
  return worker;
}

const lineHeat = createLineHeatClient(spawn, { hardwareConcurrency: () => navigator.hardwareConcurrency });

/** Draw `rounds` rounds with these settings on a pool of Workers, reporting the running total. */
export const runLineHeat = lineHeat.runLineHeat;
