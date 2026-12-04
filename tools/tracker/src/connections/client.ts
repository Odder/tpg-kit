// The Connections page's engine client (D37, D60: a tool writes its own Worker entries): one client
// for the page, @tpg-kit/connections' createConnectionsClient around this tool's Worker
// (./connections.worker.ts), made as an ES-module Worker on the first call. Where it can't be made,
// the engine runs on the main thread. state.ts imports its five calls from here.
import { createConnectionsClient } from '@tpg-kit/connections';

const client = createConnectionsClient(() => new Worker(new URL('./connections.worker.ts', import.meta.url), { type: 'module' }));

/** Hand the engine the people's points (latlng pairs, each person's first index). */
export const loadPeople = client.loadPeople;
/** Link everyone within `thresholdM` metres: the adjacency, islands and sizes. */
export const buildGraphAsync = client.buildGraphAsync;
/** Where each pair met, closest first. */
export const meetingsAsync = client.meetingsAsync;
/** All-pairs hop statistics for one island. */
export const distanceStatsAsync = client.distanceStatsAsync;
/** Stream the island's key connectors; call the returned function to stop. */
export const streamConnectors = client.streamConnectors;

export type { BuiltGraph, ConnectorUpdate, DistanceStats } from '@tpg-kit/connections';
