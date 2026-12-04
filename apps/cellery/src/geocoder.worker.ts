// The geocoder's Worker (D37): @tpg-kit/geocoder's handler with the global fetch. site.config.ts
// spawns it as an ES-module Worker (apps/gallery's, the same file).
import { createGeocoderHandler, type GeocoderWorkerRequest } from '@tpg-kit/geocoder';

const handle = createGeocoderHandler(
  (msg, transfer) => self.postMessage(msg, { transfer: transfer ?? [] }),
  (url) => fetch(url),
);
self.onmessage = (event: MessageEvent<GeocoderWorkerRequest>) => void handle(event.data);
