// The World Cup page's compute client (D37, D60: a tool writes its own Worker entries): one
// client for the page, a module singleton around this tool's Worker (./worldcup.worker.ts), made as
// an ES-module Worker on the first job. The page imports its three jobs from here.
import { createWorldCupClient } from '@tpg-kit/worldcup';

const worldcup = createWorldCupClient(() => new Worker(new URL('./worldcup.worker.ts', import.meta.url), { type: 'module' }));

/** Run the tournament Monte Carlo off the main thread. null = superseded. */
export const simulateInWorker = worldcup.simulateInWorker;
/** Run the draw-luck lottery off the main thread. null = superseded. */
export const lotteryInWorker = worldcup.lotteryInWorker;
/** Compute pairwise strength/performance analytics off the main thread. */
export const analyticsInWorker = worldcup.analyticsInWorker;
