// Proximity's radius Worker (D37, D60): @tpg-kit/geo's createRadiusHandler as its listener.
// radius-client.ts spawns it as an ES-module Worker: the radius outlines, deadzones and distance fields
// are worked out, and their tiles cut, here. A field tile goes back as an ImageBitmap where the Worker
// has createImageBitmap (checked once, as the handler takes it), as its pixels otherwise. A tile's or a
// field tile's reply hands its buffer or bitmap over; the other replies post with no transfer list.
import { createRadiusHandler, type RadiusRequest } from '@tpg-kit/geo';

const images = typeof createImageBitmap === 'function' ? { createImageBitmap, ImageData } : undefined;
const handle = createRadiusHandler<ImageBitmap>(
  (msg, transfer) => (transfer === undefined ? self.postMessage(msg) : self.postMessage(msg, { transfer: transfer as Transferable[] })),
  images,
);
self.onmessage = (event: MessageEvent<RadiusRequest>) => {
  handle(event.data);
};
