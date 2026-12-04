// The CSV editor's parse Worker (D37, D60): @tpg-kit/import's handler. parse-client.ts spawns it as an
// ES-module Worker. A reply hands its positions' buffers over; a failure's posts with no transfer
// list.
import { createParseHandler, type ParseRequest } from '@tpg-kit/import';

const handle = createParseHandler((msg, transfer) =>
  transfer === undefined ? self.postMessage(msg) : self.postMessage(msg, { transfer: transfer as Transferable[] }),
);
self.onmessage = (event: MessageEvent<ParseRequest>) => {
  void handle(event.data);
};
