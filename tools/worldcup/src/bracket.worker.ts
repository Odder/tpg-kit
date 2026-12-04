// The Tournament's Worker (D37, D60): @tpg-kit/bracket's handler. bracket-client.ts spawns it as an
// ES-module Worker: the pairwise round-robin and the draw-luck lottery run here.
import { createBracketHandler, type BracketWorkerRequest } from '@tpg-kit/bracket';

const handle = createBracketHandler((msg) => self.postMessage(msg));
self.onmessage = (event: MessageEvent<BracketWorkerRequest>) => {
  void handle(event.data);
};
