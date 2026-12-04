// The "who has met whom" graph: people from the tracker index (or a list), linked when two of
// their submissions lie within a threshold; islands, chains, all-pairs statistics and the key
// connectors. The engine runs in a Worker the app makes (D37).

export * from './graph';
export * from './analysis';
export { Engine, type BuiltGraph } from './engine';
export * from './people';
export { createConnectionsHandler, type ConnectionsPost } from './worker';
export {
  createConnectionsClient,
  type ConnectionsClient,
  type ConnectorUpdate,
  type WorkerLike,
  type Request as ConnectionsRequest,
  type Response as ConnectionsResponse,
} from './client';
