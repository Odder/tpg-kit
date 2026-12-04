import { MOCK_SERVERS } from '@tpg-kit/client/mock';
import * as geoWasm from '@tpg-kit/geo-wasm';
import { defineSite } from '@tpg-kit/shell';
import { DEMO_NAV, DEMO_TOOLS } from '@tpg-kit/shell/gallery';
import gallery from '@tpg-kit/tool-gallery';

// The gallery's site: always on the mock backend (the shell's entries drive its sign-in and its
// world), never deployed. Its platform is a whole one, as a real site's: the map data, the geocoder's
// Worker and the WASM accelerator (its thread pool defaults to navigator.hardwareConcurrency || 4).
export default defineSite({
  name: 'tpg-kit gallery',
  description: "The kit's components in each of their states, for checking them.",
  home: '/gallery',
  backend: { kind: 'mock' },
  servers: MOCK_SERVERS,
  dev: import.meta.env.DEV,
  nav: DEMO_NAV,
  tools: [gallery, ...DEMO_TOOLS],
  platform: {
    // @tpg-kit/geodata's data/ folder, which vite/geodata.ts serves at /data/.
    dataUrl: new URL('/data/', document.baseURI).href,
    workers: {
      geocoder: () => new Worker(new URL('./geocoder.worker.ts', import.meta.url), { type: 'module' }),
    },
    wasm: { module: geoWasm },
    // The Twemoji folder, for flags on Windows (@tpg-kit/ui's README).
    twemojiBaseUrl: 'https://cdn.jsdelivr.net/gh/twitter/twemoji@14.0.2/assets/svg',
  },
});
