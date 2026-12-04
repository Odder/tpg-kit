import { defineProject } from 'vitest/config';

// An adapter, tested in the node environment: MapLibre, Workers, ImageData and createImageBitmap
// are faked (README, "Tests"). The client goldens run the clients against their recordings, over the hash engine and
// the radius service, so they get room under ci:local's parallel load.
export default defineProject({
  test: {
    name: 'maplibre',
    environment: 'node',
    testTimeout: 120_000,
  },
});
