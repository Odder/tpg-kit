// Runs the connections engine off the main thread: building the graph when
// the threshold moves, and the all-pairs analytics, never freeze the page.

import { Engine } from './engine';
import type { Request, Response } from './client';

/** Where the handler's replies go: the app's Worker entry hands each to `self.postMessage`. */
export type ConnectionsPost = (data: Response) => void;

/**
 * The engine's message handler (D37): give it each message's data without waiting for the one
 * before, so a 'cancel' gets in while 'connectors' streams. One per Worker: it holds one Engine
 * and the cancelled ids.
 */
export function createConnectionsHandler(send: ConnectionsPost): (req: Request) => Promise<void> {
  const engine = new Engine();
  const cancelled = new Set<number>();

  return async (req: Request) => {
    try {
      switch (req.op) {
        case 'load':
          engine.load(req.latlng, req.ownerStart);
          send({ id: req.id, result: null });
          break;
        case 'build':
          send({ id: req.id, result: engine.build(req.thresholdM) });
          break;
        case 'meetings':
          send({ id: req.id, result: engine.meetings(req.pairs, req.limit) });
          break;
        case 'stats':
          send({ id: req.id, result: engine.distanceStats(req.island) });
          break;
        case 'connectors':
          await engine.connectors(
            req.island,
            req.top,
            (progress) => send({ id: req.id, progress }),
            () => !cancelled.has(req.id),
          );
          cancelled.delete(req.id);
          send({ id: req.id, result: null });
          break;
        case 'cancel':
          cancelled.add(req.target);
          break;
      }
    } catch (err) {
      send({ id: req.id, error: err instanceof Error ? err.message : String(err) });
    }
  };
}
