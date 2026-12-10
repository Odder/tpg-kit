// The API reference: Starlight plugins that write it into src/content/docs/reference/ at every build (and when the dev
// server starts), so it can't fall behind the code. That folder is gitignored. In order:
//   1. it's emptied, so a package that was renamed or removed leaves nothing behind;
//   2. TypeDoc documents each package (starlight-typedoc, one run per package) from every TypeScript entry point in its
//      exports, into reference/<folder>/;
//   3. the reference's front page, a table of every package and entry point; and a page for a package TypeDoc found
//      nothing in (@tpg-kit/geodata: its index.ts exports nothing, it's data), which says so and how its files are
//      imported.
// Starlight runs its plugins' config:setup one after another, in this order.

import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createStarlightTypeDocPlugin } from 'starlight-typedoc';
import { ROUTER } from './typedoc-names.mjs';

/** @typedef {import('@astrojs/starlight/types').StarlightPlugin} StarlightPlugin */
/** @typedef {import('./packages.mjs').Package} Package */

/** The TypeDoc plugin that names each entry point by its import path (typedoc-names.mjs). */
const NAMES_PLUGIN = fileURLToPath(new URL('./typedoc-names.mjs', import.meta.url));

/** Where the reference's pages go, under the site's content (src/content/docs/). */
const REFERENCE = 'reference';

/**
 * The reference's folder in this build.
 * @param {URL} srcDir Astro's src/
 */
const referenceDir = (srcDir) => new URL(`content/docs/${REFERENCE}/`, srcDir);

/** The commands that write the reference: Astro's preview serves dist/, and its sync only reads the content. */
const writes = (/** @type {string} */ command) => command === 'build' || command === 'dev';

/**
 * TypeDoc's options for a package. starlight-typedoc gives it the entry points, the tsconfig and the output folder.
 * @param {Package} pkg
 */
const typeDocOptions = (pkg) => ({
  name: pkg.name,
  // the `.` entry is the package's index page (/reference/<folder>/), the others have folders of their own
  entryModule: pkg.name,
  plugin: [NAMES_PLUGIN],
  router: ROUTER,
  // the warnings and errors, not each run's "Loaded plugin" lines
  logLevel: /** @type {const} */ ('Warn'),

  excludeInternal: true,
  excludePrivate: true,
  excludeProtected: true,

  readme: 'none',
  entryFileName: 'index',

  // Package overview
  indexFormat: /** @type {const} */ ('table'),

  // Reduce visual clutter
  hideBreadcrumbs: true,
  hidePageHeader: true,
  hidePageTitle: true,

  // Make signatures useful on their own
  useCodeBlocks: true,
  expandParameters: true,
  expandObjects: false,

  // Compact documentation
  parametersFormat: /** @type {const} */ ('table'),
  interfacePropertiesFormat: /** @type {const} */ ('table'),
  classPropertiesFormat: /** @type {const} */ ('table'),
  typeAliasPropertiesFormat: /** @type {const} */ ('table'),
  typeDeclarationFormat: /** @type {const} */ ('table'),
  enumMembersFormat: /** @type {const} */ ('table'),

  // Move examples towards the top
  blockTagsPreserveOrder: /** @type {`@${string}`[]} */ (['@example', '@deprecated']),

  tableColumnSettings: {
    hideSources: true,
    hideOverrides: true,
    hideInherited: true,
    hideModifiers: false,
    hideDefaults: false,
    leftAlignHeaders: true,
  },
});

/** Where an entry point's page is: `@tpg-kit/browser/storage` is /reference/browser/storage/ (typedoc-names.mjs). */
export const entryUrl = (/** @type {Package} */ pkg, /** @type {string} */ importPath) =>
  `/${REFERENCE}/${pkg.folder}/${importPath.slice(pkg.name.length + 1)}${importPath === pkg.name ? '' : '/'}`;

/** The page's frontmatter: TypeDoc's pages have no edit link and no previous and next links, nor do these. */
const frontmatter = (/** @type {string} */ title, /** @type {string} */ description = '') => [
  '---',
  `title: ${JSON.stringify(title)}`,
  ...(description ? [`description: ${JSON.stringify(description)}`] : []),
  'editUrl: false',
  'next: false',
  'prev: false',
  '---',
  '',
];

/**
 * The reference's front page: every package, its entry points and what it's for.
 * @param {Package[]} packages
 */
export function indexPage(packages) {
  const cell = (/** @type {string} */ text) => text.replaceAll('|', '\\|');
  return [
    ...frontmatter('API reference', 'The API of every package, written by TypeDoc from the code at every build.'),
    "Every package's API, straight from its code: TypeDoc writes these pages at every build, so they can't fall behind it. A package with more than one entry point has a page for each, named by its import path.",
    '',
    "| Package | Entry points | What it's for |",
    '| --- | --- | --- |',
    ...packages.map(
      (pkg) =>
        `| [\`${pkg.folder}\`](${entryUrl(pkg, pkg.name)}) | ${pkg.entries.map((e) => `[\`${e.importPath}\`](${entryUrl(pkg, e.importPath)})`).join('<br />')} | ${cell(pkg.description)} |`,
    ),
    '',
  ].join('\n');
}

/**
 * The page of a package with no TypeScript API: what it is, and its other exports (data, CSS), imported by path.
 * @param {Package} pkg
 */
export function noApiPage(pkg) {
  const paths = pkg.otherExports.map((p) => `\`${p}\``).join(', ');
  return [
    ...frontmatter(pkg.name),
    pkg.description,
    '',
    `Its entry point exports no code, so there's nothing here for TypeDoc to list.${paths ? ` What it gives you is files, imported by path: ${paths}.` : ''} [Its README](${pkg.github}#readme) says what each one is.`,
    '',
  ].join('\n');
}

/**
 * The reference's Starlight plugins, in the order they run.
 * @param {Package[]} packages
 * @returns {StarlightPlugin[]}
 */
export function referencePlugins(packages) {
  /** @type {StarlightPlugin} */
  const empty = {
    name: 'tpg-kit-reference-empty',
    hooks: {
      'config:setup'({ astroConfig, command }) {
        if (writes(command)) rmSync(referenceDir(astroConfig.srcDir), { recursive: true, force: true });
      },
    },
  };
  const typeDoc = packages.map((pkg) => {
    const [plugin] = createStarlightTypeDocPlugin();
    return plugin({
      entryPoints: pkg.entries.map((e) => e.file),
      tsconfig: pkg.tsconfig,
      output: `${REFERENCE}/${pkg.folder}`,
      // a package with nothing to document gets the page below instead
      errorOnEmptyDocumentation: false,
      sidebar: { label: pkg.folder, collapsed: true },
      typeDoc: typeDocOptions(pkg),
    });
  });
  /** @type {StarlightPlugin} */
  const pages = {
    name: 'tpg-kit-reference-pages',
    hooks: {
      'config:setup'({ astroConfig, command }) {
        if (!writes(command)) return;
        writeFileSync(new URL('index.md', referenceDir(astroConfig.srcDir)), indexPage(packages));
        for (const pkg of packages) {
          const dir = new URL(`${pkg.folder}/`, referenceDir(astroConfig.srcDir));
          if (existsSync(new URL('index.md', dir))) continue;
          mkdirSync(dir, { recursive: true });
          writeFileSync(new URL('index.md', dir), noApiPage(pkg));
        }
      },
    },
  };
  return [empty, ...typeDoc, pages];
}
