// TypeDoc's options for a package: the one definition of what its API is. The reference's pages (reference.mjs, through
// starlight-typedoc) and the API reports (api.mjs) both convert every package with these, so they show the same
// exports. They're in a file of their own because Node can't import reference.mjs: starlight-typedoc is TypeScript in
// node_modules, which only Astro's build reads.

import { fileURLToPath } from 'node:url';
import { ROUTER } from './typedoc-names.mjs';

/** @typedef {import('./packages.mjs').Package} Package */

/** The TypeDoc plugin that names each entry point by its import path (typedoc-names.mjs). */
const NAMES_PLUGIN = fileURLToPath(new URL('./typedoc-names.mjs', import.meta.url));

/** The TypeDoc plugin that adds the types an API uses but doesn't export (typedoc-missing-exports.mjs). */
const MISSING_EXPORTS_PLUGIN = fileURLToPath(new URL('./typedoc-missing-exports.mjs', import.meta.url));

/**
 * TypeDoc's options for a package. starlight-typedoc gives it the entry points, the tsconfig and the output folder
 * (api.mjs gives it the first two).
 * @param {Package} pkg
 */
export const typeDocOptions = (pkg) => ({
  name: pkg.name,
  // the `.` entry is the package's index page (/reference/<folder>/), the others have folders of their own
  entryModule: pkg.name,
  plugin: [NAMES_PLUGIN, MISSING_EXPORTS_PLUGIN],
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
