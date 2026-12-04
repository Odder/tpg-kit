// The Tournament page's compute client (D37, D60: a tool writes its own Worker entries): one client
// for the page, a module singleton around this tool's Worker (./bracket.worker.ts), made as an
// ES-module Worker on the first job. The page imports its two jobs from here.
import { createBracketClient } from '@tpg-kit/bracket';

const bracket = createBracketClient(() => new Worker(new URL('./bracket.worker.ts', import.meta.url), { type: 'module' }));

/** Every player against every other, over the whole seed pool. null = superseded. */
export const pairwiseInWorker = bracket.pairwiseInWorker;
/** The re-seeding lottery behind draw luck. null = superseded. */
export const luckInWorker = bracket.luckInWorker;
