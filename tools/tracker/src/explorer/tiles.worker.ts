// The Explorer's tile Worker (D37, D60): @tpg-kit/explorer's handler. tile-client.ts spawns it as an
// ES-module Worker: the submissions' points and paints are kept, and their vector tiles cut, here. A
// tile's reply hands its buffer over; the other replies post with no transfer list.
import { createTileHandler, type TileRequest } from '@tpg-kit/explorer';

const handle = createTileHandler((msg, transfer) =>
  transfer === undefined ? self.postMessage(msg) : self.postMessage(msg, { transfer: transfer as Transferable[] }),
);
self.onmessage = (event: MessageEvent<TileRequest>) => {
  handle(event.data);
};
