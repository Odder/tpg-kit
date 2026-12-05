// The single-file build of the offline verifier: src/verify.html with everything inlined
// (vite-plugin-singlefile), one file, dist/verify.html.
//
// What the site it's for decides, the site's build passes in as inline config over this file
// (Cellery's vite/offline-verifier.ts; Vite merges it in):
// - `define.__VERIFY_WORKER__`, the Worker a `?c=<code>` link reads its draw from (src/stored-draws.ts);
// - `build.outDir`, and `emptyOutDir: false`, to put verify.html beside the site's own build.
// Built on its own (`pnpm --filter verify build`, the tests' file) it's for no site: no Worker.
//
// The base is './', whatever a config says: vite-plugin-singlefile's recommended config sets it, so
// the file's dataset URL is './data/countries-10m.geojson?v=…', on the page's own site
// (src/boundaries.ts; opened from disk it fetches none).
//
// Two things stay out of the file:
// - Fair Draw is frozen on Natural Earth: the generator's OpenStreetMap side never runs here, so it
//   isn't bundled (src/osm-sampling-stub.ts);
// - the verifier uses three of @tpg-kit/widgets' components, the Fair Draw ones, and the package's
//   index also reaches the map and its WASM thread
//   pool, whose Worker files Vite would bundle even though nothing here runs them. So the file's
//   build reads those three files alone (fairdrawWidgets); the typecheck and the tests import the
//   same components through the index.
// Tailwind's config is named here rather than found from the working directory, which is the
// site's when the site builds this file.
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import autoprefixer from 'autoprefixer';
import tailwindcss from 'tailwindcss';
import { defineConfig, type Plugin } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';
import solid from 'vite-plugin-solid';

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url));

/** The Fair Draw components the verifier imports from @tpg-kit/widgets, by file. */
export const FAIRDRAW_WIDGETS = ['AirgapBadge', 'EntropyProgress', 'ManualBeacon'] as const;

/** `@tpg-kit/widgets`, imported from this app's src/, as a module exporting FAIRDRAW_WIDGETS from their own files. */
function fairdrawWidgets(): Plugin {
  const ID = '\0verify:fairdraw-widgets';
  const slashes = (path: string) => path.replaceAll('\\', '/');
  const src = slashes(here('./src/'));
  const dir = join(dirname(createRequire(import.meta.url).resolve('@tpg-kit/widgets')), 'fairdraw');
  return {
    name: 'verify-fairdraw-widgets',
    enforce: 'pre',
    resolveId: (id, importer) => (id === '@tpg-kit/widgets' && importer && slashes(importer).startsWith(src) ? ID : null),
    load: (id) =>
      id === ID ? FAIRDRAW_WIDGETS.map((name) => `export { ${name} } from ${JSON.stringify(slashes(join(dir, `${name}.tsx`)))};`).join('\n') : null,
  };
}

export default defineConfig({
  root: here('./src'),
  plugins: [fairdrawWidgets(), solid(), viteSingleFile()],
  define: { __VERIFY_WORKER__: 'null' },
  resolve: {
    alias: [{ find: /^\.\/osm-sampling$/, replacement: here('./src/osm-sampling-stub.ts') }],
  },
  css: {
    postcss: { plugins: [tailwindcss({ config: here('./tailwind.config.ts') }), autoprefixer()] },
  },
  build: {
    outDir: here('./dist'),
    emptyOutDir: true,
    cssCodeSplit: false,
    assetsInlineLimit: 100_000_000,
    rolldownOptions: {
      input: here('./src/verify.html'),
    },
  },
});
