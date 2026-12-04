// Star Pinpoint's star Worker (D37, D60): @tpg-kit/sky's createSkyHandler, handed the star catalogue
// (stars.bin, served as a build asset, and its star names), the constellation figures and the photo's
// decoding (@tpg-kit/browser/workers' decodeLuminance). The data files are @tpg-kit/sky's
// (data/stars.bin, star-names.json, constellations.json), and every message goes straight to the
// handler. The page's SkyClient spawns it.
import { decodeLuminance } from '@tpg-kit/browser/workers';
import { type AnalyzeRequest, type ConstellationFigure, createSkyHandler, createStarCatalogLoader, type FixRequest } from '@tpg-kit/sky';
import constellations from '@tpg-kit/sky/data/constellations.json';
import names from '@tpg-kit/sky/data/star-names.json';
import starsUrl from '@tpg-kit/sky/data/stars.bin?url';

const handle = createSkyHandler((msg) => self.postMessage(msg), {
  loadCatalog: createStarCatalogLoader({ starsUrl, names: names as Array<[number, string]>, fetch: (url) => fetch(url) }),
  constellations: constellations as ConstellationFigure[],
  decode: decodeLuminance,
});
self.onmessage = (e: MessageEvent<AnalyzeRequest | FixRequest>) => handle(e.data);
