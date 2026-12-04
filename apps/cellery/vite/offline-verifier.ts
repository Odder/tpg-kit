// The offline Fair Draw verifier: apps/verify's single-file verify.html, built for this site, served
// at /verify.html on the dev server and put beside the site's build, so the /verify page
// (tools/verify) can hand people a file that checks a Fair Draw offline:
// - on the dev server, the first GET of a path ending in /verify.html builds the file, once per dev
//   session (restart it to pick up verifier changes), and serves it; a failed build answers 500 with
//   its message, and the next request tries again. The file goes to node_modules/.offline-verifier/;
// - in a build, the file is written into the build's folder (dist/, dist-labs/ for labs), beside
//   index.html, after every other plugin's last step, so the service worker's precache list doesn't
//   name it.
// For this site means its Worker: a `?c=<code>` link in the file reads the draw from the Worker the
// build's backend talks to (src/backend.ts, site.meta.ts's `workers`), and from none on the mock.
// apps/verify is built through its own Vite config, by path (one app never imports another:
// depcruise's app-no-other-app). Vite merges the Worker and the
// output folder over that config.
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Connect, Plugin } from 'vite';
import { backendMode } from '../src/backend';
import { SITE_META } from '../src/site.meta';

/** apps/verify's Vite config, which builds verify.html. */
export const VERIFY_CONFIG = fileURLToPath(new URL('../../verify/vite.config.ts', import.meta.url));

/** The Worker a file built in this Vite mode reads stored draws from: the backend's, none on the mock. */
export function verifierWorker(viteMode: string): string | null {
  const mode = backendMode(viteMode);
  return mode === 'mock' ? null : SITE_META.workers[mode] || null;
}

/** Builds verify.html into `outDir` (leaving what else is there), for a site whose Worker is `worker`. */
export async function buildVerifier(outDir: string, worker: string | null): Promise<void> {
  const { build } = await import('vite');
  await build({
    configFile: VERIFY_CONFIG,
    mode: 'production',
    define: { __VERIFY_WORKER__: JSON.stringify(worker) },
    build: { outDir, emptyOutDir: false },
    logLevel: 'warn',
  });
}

export interface OfflineVerifierOptions {
  /** What builds the file (the tests pass a fake): buildVerifier. */
  build?: (outDir: string, worker: string | null) => Promise<void>;
  /** Where the dev server's copy goes. Default: node_modules/.offline-verifier/ in the app. */
  devDir?: string;
}

/** The dev server's /verify.html: built once, on the first request, then served; 500 on a failed build, retried next time. */
export function serveVerifier(dir: string, worker: string | null, buildFile: OfflineVerifierOptions['build'] = buildVerifier): Connect.NextHandleFunction {
  let building: Promise<void> | null = null;
  return (req, res, next) => {
    if (!req.url?.split('?')[0]?.endsWith('/verify.html')) return next();
    building ??= buildFile(dir, worker);
    building.then(
      () => {
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        res.end(readFileSync(join(dir, 'verify.html')));
      },
      (err) => {
        building = null; // let a later request retry
        res.statusCode = 500;
        res.setHeader('Content-Type', 'text/plain; charset=utf-8');
        res.end(`Building the offline verifier failed:\n${(err as Error).message}`);
      },
    );
  };
}

export function offlineVerifier(options: OfflineVerifierOptions = {}): Plugin {
  const buildFile = options.build ?? buildVerifier;
  let outDir: string | null = null;
  let worker: string | null = null;
  let devDir = options.devDir ?? '';
  return {
    name: 'tpg-offline-verifier',
    configResolved(config) {
      worker = verifierWorker(config.mode);
      outDir = config.command === 'build' && !config.build.ssr ? resolve(config.root, config.build.outDir) : null;
      devDir ||= resolve(config.root, 'node_modules/.offline-verifier');
    },
    configureServer(server) {
      server.middlewares.use(serveVerifier(devDir, worker, buildFile));
    },
    closeBundle: {
      order: 'post',
      sequential: true,
      async handler(error?: Error) {
        if (error || !outDir || !existsSync(outDir)) return;
        await buildFile(outDir, worker);
      },
    },
  };
}
