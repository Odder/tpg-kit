// @ts-check
import starlight from '@astrojs/starlight';
import { defineConfig } from 'astro/config';
import mermaid from 'astro-mermaid';
import { readPackages } from './src/packages.mjs';
import { referencePlugins } from './src/reference.mjs';

// Astro sends anonymous usage data from every dev, build and preview, and asks npm for a newer Astro when the dev
// server starts, unless these are set. It reads them only after it has loaded this file, so setting them here keeps
// both off for everyone, with no setup.
process.env.ASTRO_TELEMETRY_DISABLED = '1';
process.env.ASTRO_DISABLE_UPDATE_CHECK = 'true';

// Orchestrator reserves this app's port (http://tpg-kit-docs.localhost) and sets PORT when it starts the dev server.
// Fail rather than drift to another port.
const port = Number(process.env.PORT) || 4121;

const packages = readPackages();

/**
 * The packages, for the architecture page's map (src/components/PackageMap.astro), as the module
 * `virtual:tpg-kit-packages`. They're read here because a page's own import.meta.url points into the build's
 * output, not at src/, so it can't find packages/ itself. Only what the map shows: no file paths.
 */
const packagesModule = {
  name: 'tpg-kit-packages',
  resolveId: (/** @type {string} */ id) => (id === 'virtual:tpg-kit-packages' ? '\0virtual:tpg-kit-packages' : undefined),
  load: (/** @type {string} */ id) =>
    id === '\0virtual:tpg-kit-packages'
      ? `export default ${JSON.stringify(packages.map(({ folder, description, dependencies, depth, github, layer }) => ({ folder, description, dependencies, depth, github, layer })))};`
      : undefined,
};

export default defineConfig({
  site: 'https://tpg-kit.odder.dev',
  server: { port },
  // Astro's dev toolbar is for building Astro apps, and its home fetches from astro.build when opened: not needed here
  devToolbar: { enabled: false },
  vite: { plugins: [packagesModule], server: { strictPort: true }, preview: { strictPort: true } },
  integrations: [
    mermaid({
      autoTheme: true,
      enableLog: false,
    }),
    starlight({
      title: 'TPG Kit - TPG tools made easy',
      favicon: '/favicon.svg',
      social: [{ icon: 'github', label: 'GitHub', href: 'https://github.com/Odder/tpg-kit' }],
      // the API reference, written at every build (src/reference.mjs)
      plugins: referencePlugins(packages),
      routeMiddleware: './src/reference-navigation.ts',
      customCss: ['./src/styles/docs.css'],
      sidebar: [
        {
          label: 'Introduction',
          items: [
            { label: 'Welcome', slug: 'introduction/welcome' },
            { label: 'Architecture', slug: 'introduction/architecture' },
            { label: 'Getting Started', slug: 'introduction/getting-started' },
          ],
        },
        {
          label: 'Guides',
          items: [
            { label: 'Load datasets', slug: 'guides/load-datasets' },
            { label: 'Parsing coordinates', slug: 'guides/parsing-coordinates' },
            { label: 'Calculate midpoints', slug: 'guides/calculate-midpoints' },
            { label: 'Scoring a TPG game', slug: 'guides/scoring-a-hosts-game' },
          ],
        },
        {
          label: 'Reference',
          items: [{ autogenerate: { directory: 'reference', collapsed: true } }],
        },
      ],
    }),
  ],
});
