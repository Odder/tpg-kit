// The messages between the client (client.ts) and the geocoder worker, in a file
// of their own so that core code never imports the worker entry (the app's).

import type { GeoGrid, GeocoderData } from './geocoder-index';

export interface GeocoderWorkerRequest {
  id: number;
  url: string;
  grid?: GeoGrid;
}

export type GeocoderWorkerReply = { id: number; ok: true; data: GeocoderData } | { id: number; ok: false; error: string };
