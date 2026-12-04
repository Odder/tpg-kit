// Parses an import off the main thread. Columns come back joined into one
// string each (cheap to clone) and positions as transferred Float64Arrays.

import { parseImport } from './import';
import { CELL_SEP } from './tokenize';
import type { ParseRequest, ParseResponse } from './parse-client';

/** How the handler answers. The app's Worker entry passes (msg, transfer) => self.postMessage(msg, transfer). */
export type ParsePost = (data: ParseResponse, transfer?: ArrayBufferLike[]) => void;

/**
 * The parse worker's message handler (D37): the app's Worker entry routes each message's data here,
 * `self.onmessage = (e) => void handle(e.data)`.
 */
export const createParseHandler =
  (send: ParsePost) =>
  async (request: ParseRequest): Promise<void> => {
    const { id, source, filename } = request;
    try {
      const text = typeof source === 'string' ? source : await source.text();
      const p = parseImport(text, filename);
      const { lat, lng, placed } = p.positions;
      send(
        {
          id,
          headers: p.headers,
          joined: p.cols.map((c) => c.join(CELL_SEP)),
          rows: p.cols[0]?.length ?? 0,
          roles: p.roles,
          report: p.report,
          lat,
          lng,
          placed,
        },
        [lat.buffer, lng.buffer],
      );
    } catch (err) {
      send({ id, error: err instanceof Error ? err.message : String(err) } as ParseResponse);
    }
  };
