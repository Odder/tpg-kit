// One of the tracker import's KML parsers (D37): @tpg-kit/tracker's handler. site.config.ts spawns
// it as an ES-module Worker; the shell's tracker importer keeps a pool of them.
import { createTrackerParseHandler, type TrackerParseRequest } from '@tpg-kit/tracker';

const handle = createTrackerParseHandler((msg) => self.postMessage(msg));
self.onmessage = (event: MessageEvent<TrackerParseRequest>) => handle(event.data);
