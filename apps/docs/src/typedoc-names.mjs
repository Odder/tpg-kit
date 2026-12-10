// A TypeDoc plugin, loaded into every package's run (src/reference.mjs). TypeDoc names a package's entry points after
// their files (`storage/index`), so this names each one by its import path (`@tpg-kit/browser/storage`), and gives its
// pages a folder named by the rest of that path, so the address reads like the import:
// `@tpg-kit/browser/storage` is /reference/browser/storage/. The package's `.` entry is its index page
// (reference.mjs sets TypeDoc's `entryModule` to it).

import { Converter, ReflectionKind } from 'typedoc';
import { MemberRouter } from 'typedoc-plugin-markdown';
import { readPackages } from './packages.mjs';

/** The router's name, for TypeDoc's `router` option. */
export const ROUTER = 'tpg-kit-import-paths';

/** A file as a key: forward slashes, and the drive letter in one case (TypeDoc and Node can differ there). */
const key = (/** @type {string} */ file) => file.replaceAll('\\', '/').replace(/^[a-z]:/i, (d) => d.toLowerCase());

/** Every entry point's import path, by its source file. */
const importPaths = new Map(readPackages().flatMap((p) => p.entries.map((e) => [key(e.file), e.importPath])));

/** typedoc-plugin-markdown's router, with each entry point's folder named by its import path after the package's name. */
class ImportPathRouter extends MemberRouter {
  /** @param {import('typedoc').Reflection} reflection */
  getReflectionAlias(reflection) {
    const pkg = reflection.project.name;
    if (reflection.kindOf(ReflectionKind.Module) && reflection.name.startsWith(`${pkg}/`)) return reflection.name.slice(pkg.length + 1);
    return super.getReflectionAlias(reflection);
  }

  /** @param {import('typedoc').Reflection} reflection */
  getIdealBaseName(reflection) {
    // The `.` entry's members would go in a folder named after it (`@tpg-kit/browser/functions/…`): they sit at the
    // package's root instead (`functions/…`), as a one-entry package's do.
    const name = super.getIdealBaseName(reflection);
    const entry = `${reflection.project.name}/`;
    return name.startsWith(entry) ? name.slice(entry.length) : name;
  }
}

/** @param {import('typedoc').Application} app */
export function load(app) {
  app.renderer.defineRouter(ROUTER, ImportPathRouter);
  app.converter.on(Converter.EVENT_RESOLVE_BEGIN, (context) => {
    for (const module of context.project.getChildrenByKind(ReflectionKind.Module)) {
      const file = module.sources?.[0]?.fullFileName;
      const name = file === undefined ? undefined : importPaths.get(key(file));
      if (name !== undefined) module.name = name;
    }
  });
}
