// The Hashed TPG's hash Worker (D37, D60): @tpg-kit/hash's createHashHandler as its listener.
// hash-client.ts spawns a pool of them as ES-module Workers: field tiles (the wash and the marks,
// coloured), best-spot and max-points searches and cell counts are worked out here. A tile goes back as
// two ImageBitmaps where the Worker has createImageBitmap (checked once, as the handler takes it), as
// its pixels otherwise. A tile's reply hands its bitmaps or its pixels' buffers over; the other replies
// post with no transfer list.
import { createHashHandler, type HashRequest } from '@tpg-kit/hash';

const images = typeof createImageBitmap === 'function' ? { createImageBitmap, ImageData } : undefined;
const handle = createHashHandler<ImageBitmap>(
  (msg, transfer) => (transfer === undefined ? self.postMessage(msg) : self.postMessage(msg, { transfer: transfer as Transferable[] })),
  images,
);
self.onmessage = (event: MessageEvent<HashRequest>) => {
  handle(event.data);
};
