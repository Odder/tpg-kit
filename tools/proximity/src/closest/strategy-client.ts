// The classic Closest's strategy client (D37, D60: a tool writes its own Worker entries): one client for
// the page, @tpg-kit/strategy's createStrategyClient around this tool's Worker (./strategy.worker.ts),
// made as an ES-module Worker on the first hand-off (and not at all for an empty field or a failed
// precompute). The precompute runs on the page's thread, with the geo backend the site installed there.
// Closest.tsx imports its two calls.
import { createStrategyClient } from '@tpg-kit/strategy';

const client = createStrategyClient(() => new Worker(new URL('./strategy.worker.ts', import.meta.url), { type: 'module' }));

/** Kick off a strategy run; any run in flight is superseded. Returns the request id. */
export const runStrategy = client.runStrategy;
/** Drop the run in flight: its replies are ignored from here on. */
export const cancelStrategy = client.cancelStrategy;
