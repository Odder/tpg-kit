// Parses KML text in a Web Worker so the import loop can keep fetching and
// dispatching maps without blocking on single-threaded XML parsing. The pool in
// parse-client.ts dispatches one message per fetched map; this worker replies with
// the parsed rows (or an error string) tagged with the request id.

import { parseKml, type KmlRow } from './kml';

export interface ParseReq {
  id: number;
  kml: string;
}
export type ParseRes = { id: number; rows: KmlRow[] } | { id: number; error: string };

/** How the handler answers. The app's Worker entry passes (msg) => self.postMessage(msg). */
export type TrackerParsePost = (data: ParseRes) => void;

/**
 * The parse worker's message handler (D37): the app's Worker entry routes each message's data here,
 * `self.onmessage = (e) => handle(e.data)`.
 */
export const createTrackerParseHandler =
  (send: TrackerParsePost) =>
  (request: ParseReq): void => {
    const { id, kml } = request;
    try {
      send({ id, rows: parseKml(kml) });
    } catch (err) {
      send({ id, error: err instanceof Error ? err.message : String(err) });
    }
  };
