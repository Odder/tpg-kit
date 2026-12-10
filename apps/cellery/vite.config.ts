import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import solid from '@solidjs/vite-plugin';
import { backendCheck } from './vite/backend-check';
import { geodata } from './vite/geodata';
import { offlineVerifier } from './vite/offline-verifier';
import { LABS_OUT_DIR, privateTools } from './vite/private-tools';
import { pwa } from './vite/pwa';
import { siteHead } from './vite/site-head';

// The public repo's root (apps/cellery/../..). The private checkout, if any, is private/ in it.
const repoRoot = fileURLToPath(new URL('../..', import.meta.url));

// 4114 is reserved for this app by Orchestrator (http://tpg-kit.localhost), which sets PORT when it
// starts the dev server. Fail rather than drift to another port: local data lives on the origin.
const port = Number(process.env.PORT) || 4114;

// Required for SharedArrayBuffer (the WASM module's rayon threads).
const CROSS_ORIGIN_ISOLATION = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'credentialless',
};

export default defineConfig(({ mode }) => ({
  // The site's head from its config (vite/site-head.ts), the map data at /data/ (vite/geodata.ts), the
  // offline Fair Draw verifier (vite/offline-verifier.ts), the service worker (vite/pwa.ts),
  // and, for a Worker build, its Worker's address (vite/backend-check.ts).
  plugins: [solid(), privateTools({ repoRoot }), siteHead(), geodata(), offlineVerifier(), ...pwa(), backendCheck(mode)],
  // Vite builds every Worker bundle with these plugins only, so the guard goes here too. ES-module
  // Workers: @tpg-kit/geo-wasm's thread pool (Delusional's wasm-bindgen-rayon workerHelpers.js) spawns
  // them, and the shell's map and widgets providers bring it into the app's graph (D35, D46).
  worker: { format: 'es', plugins: () => [privateTools({ repoRoot })] },
  optimizeDeps: {
    // Delusional's WASM packages load their own .wasm and Worker files: not pre-bundled.
    exclude: ['@delusional/midpoint-proximity', '@delusional/point-proximity'],
    include: [
      // Only reached from the photo decoder's Worker, which the dev scanner doesn't follow: found on
      // first use, they'd force a reload mid-upload.
      'libheif-js/libheif-wasm/libheif.js',
      '@tpg-kit/browser > utif',
      // The router is served as it ships (raw .jsx, not pre-bundled), and its data modules import
      // @solidjs/web/server-functions, which imports solid-js/internal and @solidjs/signals: unbundled,
      // those were a second copy of Solid's reactive core beside the pre-bundled one, in dev only (a
      // build resolves by path and holds one). Pre-bundled, they share the pre-bundled solid-js's chunks.
      '@solidjs/web/server-functions',
    ],
  },
  resolve: {
    // One copy of Solid: private tools get the app's solid-js, DOM runtime and router, not the
    // copies in private/node_modules. privateTools() fails the build if a second copy gets in anyway.
    // @solidjs/vite-plugin 3 dedupes solid-js and @solidjs/web by itself (a labs build without this
    // list still held one copy of each, with private/'s own solid-js installed beside it); the
    // router is this list's alone, and the list says all three whatever a plugin does.
    dedupe: ['solid-js', '@solidjs/web', '@solidjs/router'],
  },
  build: {
    // A labs build (private tools included) never lands where a public deploy picks up dist/:
    // privateTools() fails a labs build that would write anywhere but LABS_OUT_DIR (dist-labs/).
    outDir: mode === 'labs' ? LABS_OUT_DIR : 'dist',
  },
  server: {
    port,
    strictPort: true,
    // The repo root, so the dev server can read private/ (outside this app) for the glob.
    fs: { allow: [repoRoot] },
    headers: CROSS_ORIGIN_ISOLATION,
  },
  preview: {
    port,
    strictPort: true,
    headers: CROSS_ORIGIN_ISOLATION,
  },
}));
