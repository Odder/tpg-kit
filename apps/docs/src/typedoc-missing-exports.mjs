// A TypeDoc plugin, loaded into every package's run (typedoc-options.mjs): typedoc-plugin-missing-exports, once per run.
// That plugin adds the types a package's API uses but doesn't export, in an `<internal>` module of the entry point that
// uses them, so the reference shows what's inside them and the API reports (api.mjs) catch a change there.
//
// - Only the package's own types: one declared in its folder. A type from the language, the DOM or a dependency is
//   theirs (the plugin would add the whole DOM to @tpg-kit/maplibre), and another package's is in that package's API.
// - Once per run: the plugin can be loaded once in a process, and both callers run TypeDoc once per package in one
//   process (starlight-typedoc in Astro's build, api.mjs in each of its threads). So each run gets a copy of its own,
//   imported afresh, on TypeDoc's Context as it was before any copy wrapped two of its methods (the plugin's way of
//   seeing every reference). The runs must convert one after another, never interleaved: both callers do, and a run
//   that converts after another one loaded throws rather than lose its types.

import { dirname } from 'node:path';
import { Context, Converter, ReflectionKind, TypeScript as ts } from 'typedoc';

/** The plugin's module. */
const PLUGIN = import.meta.resolve('typedoc-plugin-missing-exports');

/** The priority of the plugin's listener, which adds the types when TypeDoc starts resolving. */
const PLUGIN_PRIORITY = 1e9;

/** The two methods of TypeDoc's Context that each copy wraps, as TypeDoc has them. */
const original = { createSymbolReference: Context.prototype.createSymbolReference, createSymbolId: Context.prototype.createSymbolId };

/** The name of the module the types go in: the plugin's own default. */
export const INTERNAL_MODULE = '<internal>';

/** A path as a key: forward slashes, and the drive letter in one case. */
const key = (/** @type {string} */ path) => path.replaceAll('\\', '/').replace(/^[a-z]:/i, (d) => d.toLowerCase());

let runs = 0;
/** @type {import('typedoc').Application | undefined} the run whose copy is on Context now */
let current;

/** @param {import('typedoc').Application} app */
export async function load(app) {
  Object.assign(Context.prototype, original);
  const copy = await import(`${PLUGIN}?run=${++runs}`);
  copy.load(app);
  current = app;
  app.converter.on(Converter.EVENT_BEGIN, () => {
    if (current !== app) throw new Error('typedoc-missing-exports.mjs: two TypeDoc runs overlapped; they must convert one after another');
  });

  // While the plugin adds its types (between these two listeners), it adds only the package's own: the folder of the
  // tsconfig its entry points compile with.
  let adding = false;
  app.converter.on(Converter.EVENT_RESOLVE_BEGIN, () => (adding = true), PLUGIN_PRIORITY + 1);
  app.converter.on(Converter.EVENT_RESOLVE_BEGIN, () => (adding = false), PLUGIN_PRIORITY - 1);
  /** @param {ts.Symbol} symbol @param {ts.TypeChecker} checker */
  const own = (symbol, checker) => {
    const folder = `${key(dirname(app.options.getValue('tsconfig')))}/`;
    const target = symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol;
    const files = (target.getDeclarations() ?? []).map((d) => key(d.getSourceFile().fileName));
    return files.length > 0 && files.every((f) => f.startsWith(folder) && !f.includes('/node_modules/'));
  };
  const convertSymbol = app.converter.convertSymbol;
  /** @type {typeof convertSymbol} */
  app.converter.convertSymbol = function (context, symbol, exportSymbol) {
    const intoInternal = context.scope.kindOf(ReflectionKind.Module) && context.scope.name === INTERNAL_MODULE;
    if (adding && intoInternal && !own(symbol, context.checker)) return;
    return convertSymbol.call(this, context, symbol, exportSymbol);
  };
}
