import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import solid from '@solidjs/vite-plugin';
import { geodata } from './vite/geodata';

// The public repo's root (apps/gallery/../..): the dev server reads the ui packages' sources there.
const repoRoot = fileURLToPath(new URL('../..', import.meta.url));

// Orchestrator reserves this app's port (http://tpg-kit-gallery.localhost) and sets PORT when it
// starts the dev server. Fail rather than drift to another port: the gallery's storage lives on
// the origin.
const port = Number(process.env.PORT) || 4116;

// Required for SharedArrayBuffer (the WASM module's rayon threads).
const CROSS_ORIGIN_ISOLATION = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'credentialless',
};

export default defineConfig({
  plugins: [solid(), geodata()],
  // ES-module Workers: @tpg-kit/geo-wasm's thread pool (Delusional's wasm-bindgen-rayon
  // workerHelpers.js) spawns them, and so does site.config.ts's geocoder (D35, D37).
  worker: { format: 'es' },
  // Delusional's WASM packages load their own .wasm and Worker files: not pre-bundled.
  optimizeDeps: {
    exclude: ['@delusional/midpoint-proximity', '@delusional/point-proximity'],
    // The router is served as it ships (raw .jsx, not pre-bundled), and its data modules import
    // @solidjs/web/server-functions, which imports solid-js/internal and @solidjs/signals: unbundled,
    // those were a second copy of Solid's reactive core beside the pre-bundled one, in dev only (a build
    // resolves by path and holds one). Pre-bundled, they share the pre-bundled solid-js's chunks.
    include: ['@solidjs/web/server-functions'],
  },
  resolve: { dedupe: ['solid-js', '@solidjs/web', '@solidjs/router'] },
  server: {
    port,
    strictPort: true,
    fs: { allow: [repoRoot] },
    headers: CROSS_ORIGIN_ISOLATION,
  },
  preview: {
    port,
    strictPort: true,
    headers: CROSS_ORIGIN_ISOLATION,
  },
});
