// Serves @tpg-kit/geodata's data/ folder at /data/ on the dev and preview servers (its README,
// "Serving the files"), and copies it into the build's data/, where the
// deployed site serves it. apps/gallery/vite/geodata.ts, whose site is never deployed, plus the copy.
import { cpSync, createReadStream, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, extname, join, normalize, resolve, sep } from 'node:path';
import type { Connect, Plugin } from 'vite';

const TYPES: Record<string, string> = {
  '.json': 'application/json',
  '.geojson': 'application/geo+json',
  '.bin': 'application/octet-stream',
};

/** The geodata package's data/ folder, as this app resolves the package. */
export function geodataDir(): string {
  const require = createRequire(import.meta.url);
  return dirname(require.resolve('@tpg-kit/geodata/data/countries-10m.geojson'));
}

export function geodata(dir: string = geodataDir()): Plugin {
  const root = normalize(dir);
  const serve: Connect.NextHandleFunction = (req, res, next) => {
    const path = (req.url ?? '').split('?')[0];
    if (!path.startsWith('/data/')) return next();
    let file: string;
    try {
      file = normalize(join(root, decodeURIComponent(path.slice('/data/'.length))));
    } catch {
      return next();
    }
    if (!file.startsWith(root + sep)) return next();
    let size: number;
    try {
      const stat = statSync(file);
      if (!stat.isFile()) return next();
      size = stat.size;
    } catch {
      return next();
    }
    res.setHeader('Content-Type', TYPES[extname(file)] ?? 'application/octet-stream');
    res.setHeader('Content-Length', String(size));
    createReadStream(file).pipe(res);
  };
  let outDir: string | null = null;
  return {
    name: 'tpg-kit-geodata',
    configResolved: (config) => {
      outDir = config.command === 'build' ? resolve(config.root, config.build.outDir) : null;
    },
    configureServer: (server) => void server.middlewares.use(serve),
    configurePreviewServer: (server) => void server.middlewares.use(serve),
    // After the bundle is written (and checked: vite/private-tools.ts), so the map data is in the
    // build's data/. A Worker's own bundle has no outDir of its own here.
    closeBundle: () => {
      if (outDir) cpSync(root, join(outDir, 'data'), { recursive: true });
    },
  };
}
