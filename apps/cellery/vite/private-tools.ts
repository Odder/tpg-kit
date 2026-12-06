// Private tools: discovery, the guard, and one copy of Solid (docs/architecture.md, "The
// private/ checkout"). `private/` is a separate, gitignored repo checked out inside this one.
//
// Discovery. `virtual:tpg-private-tools` is the list of private tool manifests. On the dev server
// and in `vite build --mode labs` it globs `<repo>/private/tools/*/src/tool.ts` and flattens their
// default exports (one manifest or a list each). Without a private/ checkout the glob matches
// nothing and the list is empty, so a fresh clone just works. In a public build it's `[]`. A labs
// build must write LABS_OUT_DIR (dist-labs/) itself, never the public dist/ and never a link to
// somewhere else: the plugin fails it otherwise.
//
// The guard (public builds only; `--mode labs` turns it off). Everything under private/ is
// private, also when it's reached through a
// link: every path is checked with its symlinks and junctions resolved (files.ts, realPath), and
// every file against the identities of private/'s files, so a hard link to one counts as well.
// vite.config.ts also runs this plugin in every Worker bundle (`worker.plugins`), which Vite builds
// with its own plugins. A public build fails, naming the file, if:
//   - a public source is a CSS module (`*.module.css` and the like), and so is a file a public
//     CSS @import pulls in (Vite inlines that one as plain CSS, so it never reaches the module
//     graph): public code doesn't use CSS modules (D25). Their composes and @value read other
//     files in a way Vite never reports;
//   - a public source, as written, refers to anything under private/ (scan.ts): an import
//     (static or dynamic, live or dead), an import.meta.glob, a `new URL(…, import.meta.url)`
//     (an asset, or a Worker), a CSS @import (and what it pulls in) or url(), or an HTML
//     src/href. It's read before any transform: Vite's own (Oxc) drops an import() in dead code
//     from .ts/.tsx before Rolldown sees it, and Vite's CSS and HTML pipelines never resolve their
//     references through resolveId. A `?raw`, `?url`, `?worker` or `?sharedworker` import is
//     read as the JavaScript Vite writes for it (VITE_WRITES_JS): a `?raw` CSS file is a string
//     to Vite, which reads nothing it refers to, and a `?url` one comes back as `?transform-only`,
//     which is read as CSS;
//   - any import resolves under private/, from anywhere (a dependency, code a plugin writes). It
//     also catches the dead imports that do reach Rolldown, the ones only Rolldown can prove dead (a
//     flag that's `false` in another module): Rolldown resolves and loads those before tree-shaking
//     drops them, which is enough to pull in side files;
//   - publicDir (copied into dist/ as it is) is, or holds, a link or hard link into private/, a
//     Windows shortcut (.lnk, .url), which holds an absolute local path, or a Windows folder's
//     settings (desktop.ini, which Explorer writes when a folder is customised), which can;
//   - the build read a file under private/: a file some plugin named with this.addWatchFile, as Vite
//     does for every CSS @import it inlines (CSS modules' composes and @value dependencies aren't
//     named that way). Rolldown has no this.getWatchFiles() to list them, so the guard hears each
//     plugin's addWatchFile itself (recordWatchFiles);
//   - the output holds anything from private/: a chunk with a module from there, an asset whose
//     source file is there, a private file Vite was about to inline as a `data:` URI (Vite asks
//     build.assetsInlineLimit about every asset it might inline; for a private one it gets no and
//     the build fails), or the base64 of a small private file anywhere in the output (for inlining
//     that doesn't ask: `?inline`, another plugin). A base64 match whose bytes git also tracks in a
//     public file isn't a leak: the build says so and carries on. Untracked copies don't count.
//
// Known limits. The guard defends against accidents; a way past it that takes deliberate crafting
// is out of scope (D26), so these are known and left alone. private-tools.test.ts ("known limits")
// shows each one a build can show.
//   - Percent-encoded CSS urls. The scan undoes CSS escapes (`\61`) but not percent-encoding, and
//     Vite decodes a url() (`priv%61te/x.png`) before it loads the file, so the scan misses it. The
//     output checks still stop the file (an asset, or one Vite would inline). Vite doesn't decode
//     an @import, which then loads nothing.
//   - HTML entities in attributes (`src="&#112;rivate/…"`). The scan reads an attribute as written,
//     and Vite decodes it. What Vite then loads still meets the resolve-time and output checks.
//   - A `>` inside a quoted attribute (`<img alt="a > b" src="…">`). The scan's tag pattern ends
//     the tag there and misses the attributes after it; the later checks still see what Vite loads.
//   - Runtime URL strings (`fetch('/private/…')`, a path put together in code). They load nothing
//     at build time, so no private file ships, only the text of the path.
//   - What a `?raw` file refers to. A `?raw` import is the file's text, as a string, so an
//     @import or url() in `?raw` CSS (or an import in `?raw` TypeScript, as always) loads nothing:
//     the build passes and ships the path's text, never the file's content. The guard reads it as
//     Vite does (VITE_WRITES_JS); a `?raw` import of a private file itself still fails.
//   - A `dist` that's a junction or link to `dist-labs`. A labs build writes the real dist-labs/,
//     and a deploy that picks up dist/ then ships it. The plugin checks where a labs build writes,
//     not what dist/ is.
//   - A global postcss-modules config (a postcss config that runs postcss-modules over every CSS
//     file). Plain CSS is then a CSS module, and its composes and @value read files that Vite
//     reports nowhere and that D25's name check can't see.
//   - Hard links the other way round, and where the guard doesn't look. A hard link has no
//     direction: a public file that a file in private/ is a hard link to counts as private, even
//     when it was public first (the public build fails). A hard link to a file in
//     private/node_modules/ or private/.git/ isn't recognised: those are left out, because pnpm
//     hard-links every installed file to its store, which the public tree shares.
//
// One copy of Solid (every app build; not Worker bundles). Two copies break reactivity without a
// clear error: a private tool's `useContext` would find no provider and its signals wouldn't be
// tracked. private/ has its own node_modules with its own solid-js, and `resolve.dedupe` in
// vite.config.ts makes private tools use the app's. Solid 2 is three packages at run time: solid-js,
// @solidjs/signals under it (the reactive graph itself) and @solidjs/web (the DOM runtime, which
// also keeps the router's link state). The build fails unless the module graph holds exactly one
// physical solid-js/dist/solid.js, one @solidjs/signals/dist/prod/index.js and one
// @solidjs/web/dist/web.js, and no file of those three or of @solidjs/router from two places.

import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import type * as TS from 'typescript-api';
import type { Plugin, ResolvedConfig, Rollup, UserConfig } from 'vite';
import {
  cleanId,
  comparable,
  fileIdentities,
  fileIdentity,
  isWithin,
  publicCopies,
  publicDirProblems,
  realPath,
  type SmallFile,
  slash,
  smallFiles,
} from './files';
import { cssReferences, globBase, htmlReferences, type Reference, scriptReferences } from './scan';

export const PRIVATE_TOOLS_ID = 'virtual:tpg-private-tools';
const RESOLVED_ID = `\0${PRIVATE_TOOLS_ID}`;
/** Where a labs build goes (relative to the app's root): never where a public deploy looks. */
export const LABS_OUT_DIR = 'dist-labs';

/** Runtime files that must be in an app build's module graph exactly once. */
const SOLID_RUNTIME = ['solid-js/dist/solid.js', '@solidjs/signals/dist/prod/index.js', '@solidjs/web/dist/web.js'];
/** Packages none of whose files may come from two places. */
const SHARED = /^(.*\/node_modules\/(solid-js|@solidjs\/(?:signals|web|router)))\/(.+)$/;
/** The sources the guard reads as written. */
const SCRIPT = /\.(?:[cm]?[jt]s|[jt]sx)$/;
const STYLE = /\.(?:css|pcss|postcss)$/;
const HTML = /\.html$/;
/** A CSS module, as Vite recognizes one (every preprocessor's, for when one is added). */
const CSS_MODULE = /\.module\.(?:css|pcss|postcss|scss|sass|less|styl|stylus|sss)$/i;
/**
 * Queries that make Vite load a file as JavaScript it writes itself, never as the file is written:
 * `?raw` (its text, as a string), `?url` (its URL; for CSS, an import of the same file with
 * `?transform-only`, which the guard reads as CSS), `?worker` and `?sharedworker` (a wrapper).
 * Vite 8.4.0's SPECIAL_QUERY_RE: its CSS plugin skips these ids, so they're read as JavaScript.
 */
const VITE_WRITES_JS = /[?&](?:worker|sharedworker|raw|url)\b/;
/** References that aren't files: a scheme (data:, http:, blob: …), //host, or #fragment. */
const NOT_A_FILE = /^(?:[a-z][a-z\d+.-]*:|\/\/|#)/i;
/** Vite's default build.assetsInlineLimit. */
const DEFAULT_INLINE_LIMIT = 4096;
/** Below this, a file's base64 is too short to look for without false hits. */
const MIN_BASE64_BYTES = 32;

export interface PrivateToolsOptions {
  /** The public repo's root. The private checkout is `<repoRoot>/private`. */
  repoRoot: string;
}

// TypeScript, loaded once per process for public builds (the app and its Worker bundles).
let typescript: Promise<typeof TS> | undefined;
const loadTypeScript = () => {
  typescript ??= import('typescript-api').then((m) => m.default);
  return typescript;
};

/** The hooks that have this.addWatchFile. */
const WATCHING_HOOKS = ['buildStart', 'resolveId', 'load', 'transform', 'moduleParsed', 'buildEnd', 'renderStart', 'renderChunk', 'generateBundle'];

/**
 * Notes in `seen` every file a plugin names with this.addWatchFile, from now on: each of the plugins'
 * hooks runs with a context whose addWatchFile notes the file and then does what it did. Rolldown's
 * own (native) plugins have no hooks to wrap; the CSS pipeline, which names what it inlines, is Vite's.
 */
function recordWatchFiles(plugins: readonly Plugin[], seen: Set<string>): void {
  const contexts = new WeakMap<object, object>();
  const noting = (context: unknown): unknown => {
    if (typeof context !== 'object' || context === null || typeof (context as { addWatchFile?: unknown }).addWatchFile !== 'function') return context;
    let proxy = contexts.get(context);
    if (!proxy) {
      proxy = new Proxy(context, {
        get(target, key) {
          const value = Reflect.get(target, key, target) as unknown;
          if (key === 'addWatchFile') {
            return (id: string) => {
              seen.add(id);
              (value as (id: string) => void).call(target, id);
            };
          }
          // Bound to the context itself: its methods may read private fields.
          return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(target) : value;
        },
      });
      contexts.set(context, proxy);
    }
    return proxy;
  };
  type Handler = (this: unknown, ...args: unknown[]) => unknown;
  for (const plugin of plugins as unknown as readonly Record<string, unknown>[]) {
    for (const name of WATCHING_HOOKS) {
      const hook = plugin[name];
      const wrap = (handler: Handler): Handler =>
        function (this: unknown, ...args: unknown[]) {
          return handler.apply(noting(this), args);
        };
      if (typeof hook === 'function') plugin[name] = wrap(hook as Handler);
      else if (typeof hook === 'object' && hook !== null && typeof (hook as { handler?: unknown }).handler === 'function') {
        (hook as { handler: Handler }).handler = wrap((hook as { handler: Handler }).handler);
      }
    }
  }
}

export function privateTools({ repoRoot }: PrivateToolsOptions): Plugin {
  const root = slash(path.resolve(repoRoot));
  const privateDir = `${root}/private`;
  // private/ as written and with its links resolved (it may itself be a link to a checkout elsewhere).
  const privateDirs = [...new Set([privateDir, realPath(privateDir)])];
  const real = new Map<string, string>(); // realPath cache, for one build
  let privateIds = new Map<string, string>(); // identity of each private file -> its path (public builds)
  /** The private file this one is a hard link to, if it is one. */
  const hardLinkTo = (p: string) => {
    if (!privateIds.size || !path.isAbsolute(p)) return undefined;
    const id = fileIdentity(p);
    return id === undefined ? undefined : privateIds.get(id);
  };
  /** Does this path lead into private/: as written, with its links resolved, or as a hard link? */
  const inPrivate = (p: string) => {
    const clean = cleanId(p);
    if ([clean, realPath(clean, real)].some((c) => privateDirs.some((d) => isWithin(c, d)))) return true;
    return hardLinkTo(clean) !== undefined;
  };
  /** A path relative to the repo root, for messages. */
  const shown = (id: string) => {
    const clean = cleanId(id);
    return comparable(clean).startsWith(`${comparable(root)}/`) ? clean.slice(root.length + 1) : clean;
  };
  /** A path, plus where it really leads when that's somewhere else. */
  const leadsTo = (p: string) => {
    const clean = cleanId(p);
    const r = realPath(clean, real);
    if (comparable(r) !== comparable(clean)) return `${shown(p)}, a link to ${shown(r)}`;
    const twin = hardLinkTo(clean);
    return twin && comparable(twin) !== comparable(clean) ? `${shown(p)}, a hard link to ${shown(twin)}` : shown(p);
  };
  const refuse = (file: string | undefined, spec: string, target: string, via = '') =>
    `${file ? shown(file) : 'An entry point'}${via} refers to ${JSON.stringify(spec)}, which is ` +
    `${leadsTo(target)}. Public code never reaches private/, not even in dead code. Promote the code ` +
    'first (docs/architecture.md, "Promoting a tool"), or build with --mode labs.';
  const cssModule = (file: string, via = '') =>
    `${shown(file)}${via} is a CSS module. Public code doesn't use CSS modules (D25 in docs/decisions.md): ` +
    'write plain CSS. Private tools may, in labs builds.';

  let config: ResolvedConfig;
  let includePrivate = false; // dev server and labs builds
  let guard = false; // public builds, the app's and its Workers'
  let ts: typeof TS | undefined;
  let inlineLimit = DEFAULT_INLINE_LIMIT;
  let privateSmall: SmallFile[] = [];
  /** Private files Vite would have inlined as data: URIs (it was told no). */
  const aboutToInline = new Set<string>();
  const watched = new Set<string>(); // every file a plugin named with this.addWatchFile (public builds)

  type Ctx = Rollup.TransformPluginContext;

  /** Where a reference in `file` leads, if it's a file path at all. */
  async function locate(ctx: Ctx, ref: Reference, file: string, importer: string): Promise<string | undefined> {
    if (ref.kind === 'module') {
      const resolved = await ctx.resolve(ref.spec, importer, { skipSelf: true });
      if (resolved) return resolved.id;
      // A relative path into private/ counts even when it doesn't resolve (no checkout).
      const bare = ref.spec.replace(/[?#].*$/, '');
      return bare.startsWith('.') ? path.resolve(path.dirname(file), bare) : undefined;
    }
    let spec = ref.kind === 'glob' ? globBase(ref.spec) : ref.spec;
    if (NOT_A_FILE.test(spec)) return undefined;
    spec = spec.replace(/[?#].*$/, '');
    if (!spec) return undefined;
    if (spec.startsWith('/@fs/')) return spec.slice('/@fs/'.length);
    if (spec.startsWith('.')) return path.resolve(path.dirname(file), spec);
    if (spec.startsWith('/')) return path.join(config.root, spec);
    // Bare: from the file first, then as a package, the way Vite's CSS and asset resolvers try it
    // (preferRelative). A relative path that exists is what Vite takes; one that doesn't still
    // counts if it leads into private/ (through a link, say).
    const relative = path.resolve(path.dirname(file), spec);
    if (existsSync(relative)) return relative;
    return (await ctx.resolve(spec, importer, { skipSelf: true }))?.id ?? relative;
  }

  /**
   * Fails the build on a reference into private/; reads the CSS an @import pulls in, too, and
   * refuses a CSS module it pulls in (D25): Vite inlines that one as plain CSS, so it never
   * reaches the module graph, where the other CSS-module checks look.
   */
  async function check(ctx: Ctx, refs: Reference[], file: string, importer: string, seen: Set<string>, via = '') {
    for (const ref of refs) {
      const target = await locate(ctx, ref, file, importer);
      if (target === undefined) continue;
      if (inPrivate(target)) ctx.error(refuse(file, ref.spec, target, via));
      const css = cleanId(target);
      if (!ref.pulledIn) continue;
      const by = ` (pulled in by ${shown(file)}${via})`;
      if (CSS_MODULE.test(css)) ctx.error(cssModule(css, by));
      if (STYLE.test(css) && existsSync(css) && !seen.has(css)) {
        seen.add(css);
        await check(ctx, readCss(ctx, readFileSync(css, 'utf8'), css, by), css, importer, seen, by);
      }
    }
  }

  /** The references in a CSS source; a source postcss can't parse fails the build (fail closed). */
  function readCss(ctx: Ctx, code: string, file: string, via = ''): Reference[] {
    try {
      return cssReferences(code);
    } catch (err) {
      return ctx.error(
        `${shown(file)}${via} isn't CSS that postcss can read (${(err as Error).message.split('\n')[0]}), so the ` + "private-code guard can't check it.",
      );
    }
  }

  return {
    name: 'tpg-private-tools',
    enforce: 'pre',

    config(user: UserConfig, env) {
      if (env.command !== 'build' || env.mode === 'labs') return;
      const limit = user.build?.assetsInlineLimit;
      if (typeof limit === 'number') inlineLimit = Math.max(limit, DEFAULT_INLINE_LIMIT);
      return {
        build: {
          // Vite asks this about every asset it might inline as a data: URI.
          assetsInlineLimit: (file: string, content: Buffer) => {
            const inline = typeof limit === 'function' ? limit(file, content) : typeof limit === 'number' ? content.length < limit : undefined;
            if (!inPrivate(file)) return inline; // undefined: Vite's default
            if (inline ?? content.length < DEFAULT_INLINE_LIMIT) aboutToInline.add(cleanId(file));
            return false; // emitted as a file instead, so the asset check names it too
          },
        },
      };
    },

    configResolved(resolved) {
      config = resolved;
      const labs = resolved.mode === 'labs';
      includePrivate = resolved.command === 'serve' || labs;
      guard = resolved.command === 'build' && !labs;
      if (guard) recordWatchFiles(resolved.plugins, watched);
      if (resolved.command !== 'build' || resolved.isWorker) return;
      if (labs) {
        // Compared with links resolved: a dist-labs/ that's a link to dist/ (or anywhere) is refused.
        const outDir = slash(path.resolve(resolved.root, resolved.build.outDir));
        const wanted = `${realPath(slash(path.resolve(resolved.root)))}/${LABS_OUT_DIR}`;
        if (comparable(realPath(outDir)) !== comparable(wanted)) {
          throw new Error(
            `tpg-private-tools: a labs build holds private code, so it writes ${shown(wanted)}/ itself and nothing ` +
              `else, but this one would write ${leadsTo(outDir)}. Drop --outDir (or build.outDir), and make ` +
              `${LABS_OUT_DIR}/ a plain folder.`,
          );
        }
      }
      resolved.logger.info(
        labs
          ? `tpg-private-tools: labs build into ${LABS_OUT_DIR}/. Private tools are included and the guard is off.`
          : 'tpg-private-tools: public build. No private tools, and the guard is on (Workers too).',
      );
    },

    async buildStart() {
      if (!guard) return;
      privateIds = fileIdentities(privateDirs);
      if (!config.isWorker && config.publicDir) {
        const found = publicDirProblems(config.publicDir, inPrivate);
        const lines = [
          ...found.private.map(leadsTo),
          ...found.shortcuts.map((f) => `${shown(f)}: a Windows shortcut, which holds an absolute local path`),
          ...found.folderSettings.map((f) => `${shown(f)}: a Windows folder's settings, which can hold an absolute local path`),
        ];
        if (lines.length) {
          this.error(
            `publicDir (${shown(config.publicDir)}) is copied into the public build as it is, and it holds what ` +
              `the public build can't ship:\n  ${lines.join('\n  ')}\nPublic code never reaches private/.`,
          );
        }
      }
      ts = await loadTypeScript();
      privateSmall = privateDirs.flatMap((d) => smallFiles(d, MIN_BASE64_BYTES, inlineLimit));
    },

    async resolveId(source, importer, options) {
      if (source === PRIVATE_TOOLS_ID) return RESOLVED_ID;
      if (!guard) return null;
      const resolved = await this.resolve(source, importer, { ...options, skipSelf: true });
      if (resolved && inPrivate(resolved.id)) this.error(refuse(importer, source, resolved.id));
      return resolved;
    },

    load(id) {
      if (id !== RESOLVED_ID) return null;
      if (!includePrivate) return 'export default [];\n';
      // A virtual module has no directory, so the glob starts at the project root (`/`).
      const toolsDir = slash(path.relative(config.root, `${privateDir}/tools`));
      const glob = `/${toolsDir}/*/src/tool.ts`;
      return [
        `const modules = import.meta.glob(${JSON.stringify(glob)}, { eager: true });`,
        'const tools = [];',
        'for (const [file, mod] of Object.entries(modules)) {',
        '  if (mod.default === undefined) {',
        `    throw new Error(file + ${JSON.stringify(" has no default export: a tool's src/tool.ts default-exports its manifest.")});`,
        '  }',
        '  tools.push(...[mod.default].flat());',
        '}',
        'export default tools;',
        '',
      ].join('\n');
    },

    // Before every other plugin's transform, so this is the source as written.
    transform: {
      order: 'pre',
      async handler(code, id) {
        const file = cleanId(id);
        if (!guard || !ts || id.startsWith('\0') || file.includes('/node_modules/')) return null;
        if (CSS_MODULE.test(file) && !inPrivate(file)) this.error(cssModule(file));
        const seen = new Set([file]);
        if (VITE_WRITES_JS.test(id)) {
          // JavaScript that Vite wrote from the file (its text, its URL, a Worker wrapper), not the
          // file as written: read as JavaScript, whatever the file is. A `?raw` CSS file is then a
          // string, as it is for Vite, which reads nothing it refers to.
          await check(this, scriptReferences(ts, file, code, ts.ScriptKind.JS), file, id, seen);
        } else if (SCRIPT.test(file)) {
          await check(this, scriptReferences(ts, file, code), file, id, seen);
        } else if (STYLE.test(file)) {
          await check(this, readCss(this, code, file), file, id, seen);
        } else if (HTML.test(file)) {
          const { refs, scripts, styles } = htmlReferences(code);
          await check(this, refs, file, id, seen);
          for (const s of scripts) await check(this, scriptReferences(ts, file, s, ts.ScriptKind.TS), file, id, seen);
          for (const s of styles) await check(this, readCss(this, s, file, ' (an inline style)'), file, id, seen);
        }
        return null;
      },
    },

    generateBundle(_options, bundle) {
      if (!guard) return;
      const leaked: string[] = [];
      const named = new Set<string>(); // private files already reported
      const report = (file: string, line: string) => {
        named.add(comparable(cleanId(file)));
        leaked.push(line);
      };
      const hits = new Map<SmallFile, string[]>(); // private file -> outputs with its base64
      for (const out of Object.values(bundle)) {
        if (out.type === 'chunk') {
          for (const id of out.moduleIds) if (inPrivate(id)) report(id, `${out.fileName} ← ${leadsTo(id)} (a module)`);
        } else {
          const sources = new Set([...(out.originalFileNames ?? []), ...(out.originalFileName ? [out.originalFileName] : [])]);
          for (const name of sources) {
            const source = path.resolve(config.root, name);
            if (inPrivate(source)) report(source, `${out.fileName} ← ${leadsTo(source)} (an asset)`);
          }
        }
        const text = out.type === 'chunk' ? out.code : typeof out.source === 'string' ? out.source : Buffer.from(out.source).toString('latin1');
        for (const p of privateSmall) if (text.includes(p.base64)) hits.set(p, [...(hits.get(p) ?? []), out.fileName]);
      }
      // Bytes that git also tracks in a public file aren't a leak, whichever file they came from.
      const copies = hits.size ? publicCopies(root, privateDirs, [...hits.keys()]) : new Map<SmallFile, string>();
      for (const [p, outputs] of hits) {
        const copy = copies.get(p);
        if (copy) {
          this.info(
            `${outputs.join(', ')} holds the bytes of ${shown(p.file)} (as base64), but git also tracks them in the ` + `public ${shown(copy)}: not a leak.`,
          );
        } else {
          for (const o of outputs) report(p.file, `${o} ← ${shown(p.file)} (its bytes, as base64)`);
        }
      }
      for (const file of aboutToInline) report(file, `${leadsTo(file)}: Vite was about to inline it as a data: URI`);
      for (const file of watched) {
        if (inPrivate(file) && !named.has(comparable(cleanId(file)))) report(file, `${leadsTo(file)}: the build read it`);
      }
      for (const id of this.getModuleIds()) {
        const file = cleanId(id);
        if (CSS_MODULE.test(file) && !inPrivate(file)) leaked.push(`${shown(file)}: a CSS module (D25: public code doesn't use them)`);
      }
      if (leaked.length) {
        this.error(
          `Private code or data would ship in this public build:\n  ${leaked.join('\n  ')}\n` +
            'Public code never reaches private/. Build with --mode labs to include private tools.',
        );
      }
    },

    buildEnd(error) {
      if (error || config.command !== 'build' || config.isWorker) return;
      const copies = new Map<string, Set<string>>(); // package-relative file -> physical paths
      for (const raw of this.getModuleIds()) {
        const m = cleanId(raw).match(SHARED);
        if (!m) continue;
        const file = `${m[2]}/${m[3]}`;
        copies.set(file, (copies.get(file) ?? new Set()).add(cleanId(raw)));
      }
      const problems: string[] = [];
      const times = (file: string, ids: Set<string>) =>
        `${file} is in the module graph ${ids.size} time${ids.size === 1 ? '' : 's'}` + [...ids].map((id) => `\n      ${shown(id)}`).join('');
      for (const file of SOLID_RUNTIME) {
        const ids = copies.get(file) ?? new Set<string>();
        if (ids.size !== 1) problems.push(times(file, ids));
      }
      for (const [file, ids] of copies) {
        if (!SOLID_RUNTIME.includes(file) && ids.size > 1) problems.push(times(file, ids));
      }
      if (problems.length) {
        this.error(
          `Not one copy of Solid:\n  - ${problems.join('\n  - ')}\n` +
            'Two copies of Solid break reactivity without a clear error. resolve.dedupe in ' +
            "apps/cellery/vite.config.ts must list solid-js, @solidjs/web and @solidjs/router, so private tools use the app's.",
        );
      }
      const runtime = SOLID_RUNTIME.map((file) => shown([...(copies.get(file) ?? [])].join(', ')));
      config.logger.info(`tpg-private-tools: one copy of Solid: ${runtime.join(', ')}, once each.`);
    },
  };
}
