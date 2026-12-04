// The Connections engine's Worker (D37, D60): @tpg-kit/connections' handler. client.ts spawns it as
// an ES-module Worker: the people are loaded, the graph built and the all-pairs analytics run here,
// off the page's thread. Each message goes to the handler as it comes, without waiting for the one
// before, so a cancel gets in while a connectors stream is running.
import { type ConnectionsRequest, createConnectionsHandler } from '@tpg-kit/connections';

const handle = createConnectionsHandler((msg) => self.postMessage(msg));
self.onmessage = (event: MessageEvent<ConnectionsRequest>) => {
  void handle(event.data);
};
