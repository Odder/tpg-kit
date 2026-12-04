// Line Heat's Worker (D37, D60): @tpg-kit/line-heat's handler. client.ts spawns a pool of them as
// ES-module Workers; each draws rounds with the real generator (@tpg-kit/targets).
//
// The generator's land, water and country draws (European Lines) read the geocoder's maps, which a
// Worker installs for itself (D31) from the site's data folder: the client says where that is, in the
// first message it posts to each Worker (`install`), and the entry installs the geocoder's platform
// and targets' maps from it before any request comes.
// With no data folder (a site without one) nothing is installed, and a draw that needs the maps
// fails as it does when they can't be fetched.
import { osmMaps, setGeocoderPlatform } from '@tpg-kit/geocoder';
import { createLineHeatHandler, type LineHeatRequest } from '@tpg-kit/line-heat';
import { setOsmMaps } from '@tpg-kit/targets';

/** The client's first message to each Worker: the site's data folder (SitePlatform.dataUrl), or null. */
export interface LineHeatInstall {
  type: 'install';
  dataUrl: string | null;
}

const handle = createLineHeatHandler((msg, transfer) => self.postMessage(msg, { transfer: transfer as Transferable[] }));
self.onmessage = (event: MessageEvent<LineHeatRequest | LineHeatInstall>) => {
  const msg = event.data;
  if (msg.type === 'install') {
    if (msg.dataUrl !== null) {
      // The global fetch, looked up at each call, as the site's own platform has it.
      setGeocoderPlatform({ baseUrl: msg.dataUrl, fetch: (url) => fetch(url) });
      setOsmMaps(osmMaps);
    }
    return;
  }
  void handle(msg);
};
