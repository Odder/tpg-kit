// The layer rules from docs/architecture.md ("Layers and dependency rules"), checked by
// dependency-cruiser. Run it with `pnpm depcruise`. Every rule is an error.
//
// Workspace packages are imported by name (`@tpg-kit/geo`). pnpm links them into node_modules,
// and the resolver follows the link to the real path (`packages/geo/src/index.ts`), so the rules
// below can be written as path rules: the top-level folder says which layer a file is in. The one
// exception is an import that doesn't resolve (see "By name" below).

const fs = require('node:fs');
const path = require('node:path');

// Which packages/* are adapters, and the order inside ui/: one list, shared with
// tooling/scripts/check-core-types.mjs.
const { ADAPTERS, OWN_LAYER, UI_ORDER } = require('./layers.cjs');

const CORE = `^packages/(?!(?:${[...ADAPTERS, ...OWN_LAYER].join('|')})/)[^/]+/`;
const ADAPTER = `^packages/(?:${ADAPTERS.join('|')})/`;
const TOKENS = '^packages/tokens/';
const UI = '^ui/';
const TOOL = '^tools/';

// A core package's runtime files: what core.json compiles, its src/ without the test files
// (*.test.ts), the test helpers (*.test-utils.ts) and the fixtures (__fixtures__/). Those may not
// use Node. The test files may (D20), and so may the files outside src/ (a data package's rebuild
// scripts in scripts/, a package's own vitest.config.ts), which run on Node. So a runtime file may
// not import its own package's files outside src/ (core-src-stays-in-src): the rules above would
// let what those import through.
const CORE_RUNTIME = `${CORE}src/`;
// The same, with the package's folder captured for the rules' $1.
const CORE_RUNTIME_OF = `^packages/(?!(?:${[...ADAPTERS, ...OWN_LAYER].join('|')})/)([^/]+)/src/`;
const TEST_FILE = ['\\.test\\.ts$', '\\.test-utils\\.ts$', '/__fixtures__/'];

// Test code anywhere in the workspace, for no-runtime-imports-test-code: the tests (*.test.*,
// *.spec.*), their helpers (*.test-utils.*), fixtures (__fixtures__/), vitest's configs
// (vitest.config.*) and setup files (test-setup.*), and the shared test tooling in tooling/vitest/
// (@tpg-kit/vitest: the preset, solid.ts, isn't test-named), by path and by name. Broader than
// TEST_FILE on purpose: a runtime file may import none of them, whatever the extension.
const TEST_CODE = [
  '\\.(?:test|spec)\\.[^/]+$',
  '\\.test-utils\\.[^/]+$',
  '(?:^|/)__fixtures__/',
  '(?:^|/)vitest\\.config\\.[^/]+$',
  '(?:^|/)test-setup\\.[^/]+$',
  '^tooling/vitest/',
  '^@tpg-kit/vitest(?:[/?]|$)',
];
const NODE_MODULES = '(?:^|/)node_modules/';

// An npm package, installed (".../node_modules/solid-js/...") or not (the bare "solid-js", also
// with a subpath or a query).
const npm = (names) => `(?:^|/)node_modules/(?:${names})(?:/|$)|^(?:${names})(?:[/?]|$)`;
const SOLID = npm('solid-js|@solidjs/[^/]+');
const MAPLIBRE = npm('maplibre-gl');

// By name. A package subpath with a Vite query (`@tpg-kit/tool-x/worker?worker`) never resolves
// in dependency-cruiser, so it has no path that says which layer it points at, and its `resolved`
// is the specifier as written. So every layer rule also matches the specifier by package name.
// The names follow check:packages: `@tpg-kit/<folder>` in packages/ and ui/, and
// `@tpg-kit/tool-<folder>` in tools/. An app's name is read from its package.json, and the ui/
// folders from disk (unlisted ones too). A resolved import's path never starts with a package
// name, so these patterns only ever see unresolved specifiers.
const ROOT = path.join(__dirname, '..');
const foldersIn = (dir) => {
  try {
    return fs
      .readdirSync(path.join(ROOT, dir), { withFileTypes: true })
      .filter((e) => e.isDirectory())
      .map((e) => e.name);
  } catch {
    return [];
  }
};
const nameOf = (dir) => {
  try {
    return JSON.parse(fs.readFileSync(path.join(ROOT, dir, 'package.json'), 'utf8')).name;
  } catch {
    return undefined;
  }
};
const escapeRegExp = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// [] when there are no names, so a rule's `path` list simply has nothing extra.
const named = (names) => (names.length ? [`^(?:${names.map(escapeRegExp).join('|')})(?:[/?]|$)`] : []);
const scoped = (folders) => named(folders.map((f) => `@tpg-kit/${f}`));

// Every @tpg-kit package name in the public workspace, read from the package.json files in the
// folders pnpm-workspace.yaml lists. check:packages fails on a workspace glob it has no rules for,
// so a new top-level folder can't slip past this list either.
const WORKSPACE_FOLDERS = ['packages', 'ui', 'tools', 'apps', 'tooling'];
const WORKSPACE_NAMES = WORKSPACE_FOLDERS.flatMap((dir) => foldersIn(dir).map((f) => nameOf(`${dir}/${f}`))).filter(
  (n) => typeof n === 'string' && n.startsWith('@tpg-kit/'),
);

const UI_FOLDERS = [...new Set([...UI_ORDER, ...foldersIn('ui')])];
const ADAPTER_NAME = scoped(ADAPTERS);
const UI_NAME = scoped(UI_FOLDERS);
const TOOL_NAME = ['^@tpg-kit/tool-[^/?]+(?:[/?]|$)'];
const APP_NAME = named(
  foldersIn('apps')
    .map((f) => nameOf(`apps/${f}`))
    .filter((n) => typeof n === 'string' && n),
);

// Imports that are fine although dependency-cruiser can't resolve them, matched on the raw
// specifier:
// - `virtual:…`: modules a Vite plugin serves (virtual:pwa-register, the private tools list).
// - `astro:…`: Astro's own modules (astro:content, in the docs site's apps/docs/src/content.config.ts).
// - a package import (not relative, not absolute) that ends in one of Vite's own query suffixes:
//   ?worker, ?sharedworker, ?url, ?raw, ?inline, ?no-inline or ?init, alone or chained with `&`
//   (`?worker&inline`). Those never resolve here, and the by-name patterns above still hold them
//   to the layer rules. A relative import with a query isn't exempt: it resolves whenever the
//   file exists (the query is stripped), so if it doesn't resolve, the file is missing. That's
//   what catches `../../private/…/worker.ts?worker` in a clone without private/.
// Any other unresolvable specifier is an error.
const VITE_QUERY = 'worker|sharedworker|url|raw|inline|no-inline|init';
const RESOLVES_ELSEWHERE = ['^virtual:', '^astro:', `^[^./][^?]*\\?(?:${VITE_QUERY})(?:&(?:${VITE_QUERY}))*$`];

// Node built-ins with a query (`fs?raw`, `node:fs?raw`, `fs/promises?url`). They never resolve, so
// dependency-cruiser doesn't type them as "core", and the query exemption above would let them
// through. It strips `node:` before the rules see a specifier (`node:fs?raw` arrives as `fs?raw`,
// and `node:test?raw` as `test?raw`), so the node:-only modules (`node:test`, `node:sqlite` …) are
// in the list by their bare names too. (No nested quantifier: dependency-cruiser refuses a rule
// whose pattern safe-regex calls unsafe.)
const NODE_BUILTINS = [...new Set(require('node:module').builtinModules.map((m) => m.replace(/^node:/, '').split('/')[0]))];
const BUILTIN_WITH_QUERY = `^(?:node:)?(?:${NODE_BUILTINS.map(escapeRegExp).join('|')})(?:\\?|/[^?]*\\?)`;

// A ui package's gallery: its src/gallery.tsx (or .ts) and anything under its src/gallery/,
// and its `./gallery` subpath by name, `@tpg-kit/<pkg>/gallery[/…]` (as written when it doesn't
// resolve: with a query, or from a package that doesn't depend on it; resolved, it's the file).
const GALLERY = ['^ui/[^/]+/src/gallery(?:\\.tsx?$|/)', '^@tpg-kit/[^/?]+/gallery(?:[/?]|$)'];
// Who may import one: the gallery files themselves (src/gallery.*, their tests too, and
// src/gallery/), the gallery tool and the gallery's own site.
const GALLERY_IMPORTERS = ['^ui/[^/]+/src/gallery(?:\\.[^/]+$|/)', '^tools/gallery/', '^apps/gallery/'];

// ui/<pkg> may import the ui packages before it in UI_ORDER, and itself. One rule per package,
// so a violation names the importer's place in the order.
const uiOrderRules = UI_ORDER.map((pkg, i) => {
  const allowed = UI_ORDER.slice(0, i + 1);
  return {
    name: `ui-order-${pkg}`,
    comment: `ui/${pkg} may import only ${i === 0 ? 'itself' : `ui/${UI_ORDER.slice(0, i).join(', ui/')} and itself`} (order: ${UI_ORDER.join(' < ')}).`,
    severity: 'error',
    from: { path: `^ui/${pkg}/` },
    to: {
      path: [UI, ...scoped(UI_FOLDERS.filter((f) => !allowed.includes(f)))],
      pathNot: `^ui/(?:${allowed.join('|')})/`,
    },
  };
});

/** @type {import('dependency-cruiser').IConfiguration} */
module.exports = {
  forbidden: [
    {
      name: 'core-no-solid',
      comment: 'Core packages are framework-free: no solid-js (or @solidjs/*).',
      severity: 'error',
      from: { path: CORE },
      to: { path: SOLID },
    },
    {
      name: 'core-no-maplibre',
      comment: 'Core packages never import maplibre-gl. MapLibre code belongs in packages/maplibre.',
      severity: 'error',
      from: { path: CORE },
      to: { path: MAPLIBRE },
    },
    {
      name: 'core-no-adapters',
      comment: `Core runtime files never import an adapter (${ADAPTERS.join(', ')}). The adapter takes core, not the other way round. Test files may (D20), for equivalence tests against a real kernel.`,
      severity: 'error',
      from: { path: CORE_RUNTIME, pathNot: TEST_FILE },
      to: { path: [ADAPTER, ...ADAPTER_NAME] },
    },
    {
      name: 'core-no-node-builtins',
      comment:
        'Core runtime files (src/, minus *.test.ts, *.test-utils.ts and __fixtures__/) never import Node built-ins (node:* or the bare names). Test files may (D20), and so may files outside src/ (scripts/, vitest.config.ts).',
      severity: 'error',
      from: { path: CORE_RUNTIME, pathNot: TEST_FILE },
      to: { dependencyTypes: ['core'] },
    },
    {
      name: 'core-src-stays-in-src',
      comment:
        "Core runtime files (src/, minus *.test.ts, *.test-utils.ts and __fixtures__/) never import their own package's files outside src/ (scripts/, data/, package.json, vitest.config.ts …). core-no-adapters and core-no-node-builtins don't look at what those files import, so a src/index.ts that re-exported ../scripts/x.ts would leave the layer through it. Test files may (D20).",
      severity: 'error',
      from: { path: CORE_RUNTIME_OF, pathNot: TEST_FILE },
      to: { path: '^packages/$1/', pathNot: '^packages/$1/src/' },
    },
    {
      name: 'core-no-node-builtins-with-query',
      comment:
        'Core runtime files never import a Node built-in with a query either (fs?raw, node:fs?raw). It never resolves, so the query exemption in not-to-unresolvable would let it through.',
      severity: 'error',
      from: { path: CORE_RUNTIME, pathNot: TEST_FILE },
      to: { couldNotResolve: true, path: BUILTIN_WITH_QUERY },
    },
    {
      name: 'core-no-upper-layers',
      comment: 'Core packages never import ui/, tools/ or apps/.',
      severity: 'error',
      from: { path: CORE },
      to: { path: ['^(?:ui|tools|apps)/', ...UI_NAME, ...TOOL_NAME, ...APP_NAME] },
    },
    {
      name: 'adapter-no-solid',
      comment: 'Adapters are platform-bound but framework-free: no solid-js (or @solidjs/*).',
      severity: 'error',
      from: { path: ADAPTER },
      to: { path: SOLID },
    },
    {
      name: 'adapter-no-upper-layers',
      comment: 'Adapters never import ui/, tools/ or apps/.',
      severity: 'error',
      from: { path: ADAPTER },
      to: { path: ['^(?:ui|tools|apps)/', ...UI_NAME, ...TOOL_NAME, ...APP_NAME] },
    },
    {
      name: 'adapter-no-other-adapter',
      comment:
        "An adapter never imports another adapter (D39): another adapter's kernel comes in through a slot the app installs (D31). By path and by package name. Its test files (*.test.ts, *.test-utils.ts, __fixtures__/) may, as a core package's tests may import an adapter (D20).",
      severity: 'error',
      from: { path: `^packages/(${ADAPTERS.join('|')})/`, pathNot: TEST_FILE },
      to: { path: [ADAPTER, ...ADAPTER_NAME], pathNot: ['^packages/$1/', '^@tpg-kit/$1(?:[/?]|$)'] },
    },
    {
      name: 'tokens-import-nothing',
      comment:
        'packages/tokens imports nothing outside itself, not even a type. Its test code (*.test.ts, *.test-utils.ts, __fixtures__/) and its vitest.config.ts run on Node and may import vitest, node:* and Tailwind, as core tests may (D20).',
      severity: 'error',
      from: { path: TOKENS, pathNot: [...TEST_FILE, `${TOKENS}vitest\\.config\\.ts$`] },
      to: { pathNot: TOKENS },
    },
    {
      name: 'no-runtime-imports-test-code',
      comment:
        'Runtime code never imports test code: a test (*.test.*, *.spec.*), a test helper (*.test-utils.*), a fixture (__fixtures__/), a vitest.config.*, a test-setup.* or the shared test tooling (tooling/vitest/, @tpg-kit/vitest). The layer rules exempt test code by its name (a core test may import an adapter or Node, a tokens test may import Tailwind), so a runtime file that imported a test-named file would leave its layer through it.',
      severity: 'error',
      from: { pathNot: [...TEST_CODE, NODE_MODULES] },
      to: { path: TEST_CODE, pathNot: NODE_MODULES },
    },
    {
      name: 'ui-no-tools-or-apps',
      comment: 'ui/ packages never import tools/ or apps/.',
      severity: 'error',
      from: { path: UI },
      to: { path: ['^(?:tools|apps)/', ...TOOL_NAME, ...APP_NAME] },
    },
    ...uiOrderRules,
    {
      name: 'ui-unlisted',
      comment:
        'A ui/ package that is not in UI_ORDER (tooling/layers.cjs) has no place in the order yet, so it may import only itself from ui/. Add it to UI_ORDER.',
      severity: 'error',
      from: { path: `^ui/(?!(?:${UI_ORDER.join('|')})/)([^/]+)/` },
      to: { path: [UI, ...UI_NAME], pathNot: ['^ui/$1/', '^@tpg-kit/$1(?:[/?]|$)'] },
    },
    {
      name: 'gallery-only-from-the-gallery',
      comment:
        "A package's gallery (src/gallery.tsx, src/gallery/, the `@tpg-kit/<pkg>/gallery` subpath) is imported only by gallery files, tools/gallery and apps/gallery (T-046). It runs on the mock and is never deployed: no site, other tool or package's runtime file may reach it, by path or by name.",
      severity: 'error',
      from: { pathNot: GALLERY_IMPORTERS },
      to: { path: GALLERY },
    },
    {
      name: 'tool-no-other-tool',
      comment: 'A tool never imports another tool. Shared code moves down a layer; cross-tool links go through link().',
      severity: 'error',
      from: { path: `${TOOL}([^/]+)/` },
      to: { path: [TOOL, ...TOOL_NAME], pathNot: [`${TOOL}$1/`, '^@tpg-kit/tool-$1(?:[/?]|$)'] },
    },
    {
      name: 'tool-no-apps',
      comment: 'Tools never import apps/. An app imports its tools.',
      severity: 'error',
      from: { path: TOOL },
      to: { path: ['^apps/', ...APP_NAME] },
    },
    {
      name: 'app-no-other-app',
      comment:
        "An app never imports another app, with one exception (D72): the Worker reads Cellery's server list, apps/cellery/src/servers.ts, through Cellery's `cellery/servers` entry, so the site and its Worker share one list (app-worker-only-cellery-servers).",
      severity: 'error',
      from: { path: '^apps/(?!worker/)([^/]+)/' },
      // itself, by path or by name, is fine (an app's folder is its package's name)
      to: { path: ['^apps/', ...APP_NAME], pathNot: ['^apps/$1/', '^$1(?:[/?]|$)'] },
    },
    {
      name: 'app-worker-only-cellery-servers',
      comment:
        "The Worker's one import from another app (D72): Cellery's server list, apps/cellery/src/servers.ts, and nothing else of Cellery's or any app's, by path or by name.",
      severity: 'error',
      from: { path: '^apps/worker/' },
      to: { path: ['^apps/', ...APP_NAME], pathNot: ['^apps/worker/', '^worker(?:[/?]|$)', '^apps/cellery/src/servers\\.ts$'] },
    },
    {
      name: 'no-private-from-public',
      comment: 'Nothing public imports private/ (it is a separate, gitignored repo).',
      severity: 'error',
      from: { pathNot: '^private/' },
      to: { path: '^private/' },
    },
    {
      name: 'not-to-unresolvable',
      comment:
        'Every public import resolves. In a clone without private/, an import of a private/ path is caught here (no-private-from-public only sees it when the file exists), with or without a query. Exempt: virtual: modules, and package imports with a Vite query, which the layer rules check by name (RESOLVES_ELSEWHERE).',
      severity: 'error',
      from: { pathNot: '^private/' },
      to: { couldNotResolve: true, pathNot: RESOLVES_ELSEWHERE },
    },
    {
      name: 'unknown-tpg-kit-package',
      comment:
        'An @tpg-kit/<name> import that does not resolve (one with a Vite query, or an undeclared package) must name a package in the public workspace (packages/, ui/, tools/, apps/, tooling/). The layer rules check such imports by name, which only works for a name that exists.',
      severity: 'error',
      from: { pathNot: '^private/' },
      to: {
        couldNotResolve: true,
        path: '^@tpg-kit/',
        ...(WORKSPACE_NAMES.length ? { pathNot: named(WORKSPACE_NAMES) } : {}),
      },
    },
    {
      name: 'no-circular',
      comment: 'No cycles at any level, packages included.',
      severity: 'error',
      // geo-wasm's generated output has a cycle by design: geo_wasm.js imports wasm-bindgen-rayon's
      // workerHelpers.js, which imports the package back (`import('../../..')`) inside each pool
      // worker. It's committed as built (D36), so it's left out of this rule only.
      from: { pathNot: '^packages/geo-wasm/src/wasm/' },
      to: { circular: true },
    },
  ],
  options: {
    // Not scanned as starting points, and not followed when something imports them. They still
    // show up as targets: an npm package's entry file (often in its dist/) is what core-no-solid
    // and the like match, and a private/ file is what no-private-from-public matches.
    doNotFollow: { path: ['(?:^|/)node_modules/', '^private/'] },
    // Our own build output only (dist/, and dist-labs/ for an app's labs build), anchored to the
    // repo root and the workspace packages. An unanchored dist/ would also drop every dependency
    // whose entry file is in its dist/ (maplibre-gl, @solidjs/router, exifr …) from the graph, and
    // with it the rules about them. And .astro/: the types and modules Astro writes for the docs site,
    // and .examples/: the docs' examples as check:docs writes them.
    exclude: {
      path: [
        '^\\.git/',
        '^(?:dist|dist-labs|coverage|\\.wrangler)/',
        '^(?:packages|ui|tools|apps|tooling)/[^/]+/(?:dist|dist-labs|coverage|\\.wrangler|\\.astro|\\.examples)/',
      ],
    },
    // Type-only imports count: a core package doesn't even reference Solid's types.
    tsPreCompilationDeps: true,
    enhancedResolveOptions: {
      exportsFields: ['exports'],
      conditionNames: ['import', 'require', 'node', 'default', 'types'],
      mainFields: ['module', 'main', 'types', 'typings'],
    },
  },
};
