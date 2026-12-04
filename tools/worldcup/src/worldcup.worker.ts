// The World Cup's Worker (D37, D60): @tpg-kit/worldcup's handler. client.ts spawns it as an ES-module
// Worker: the tournament simulation, the draw lottery and the analytics run here.
import { createWorldCupHandler, type WorkerRequest } from '@tpg-kit/worldcup';

const handle = createWorldCupHandler((msg) => self.postMessage(msg));
self.onmessage = (event: MessageEvent<WorkerRequest>) => {
  void handle(event.data);
};
