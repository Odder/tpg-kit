// Serves @tpg-kit/geodata's data/ folder at /data/ on the dev and preview servers (its README,
// "Serving the files"). The gallery is never deployed, so its build doesn't
// copy the 51 MB folder into dist/: a preview of a build still has it, from here.
import { createReadStream, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, extname, join, normalize, sep } from 'node:path';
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
  return {
    name: 'tpg-kit-geodata',
    configureServer: (server) => void server.middlewares.use(serve),
    configurePreviewServer: (server) => void server.middlewares.use(serve),
  };
}
