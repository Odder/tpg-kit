// For the guard's tests: a small repo under the OS temp folder (an app in apps/site, a private/
// folder, a stand-in solid-js), built with Vite and the guard, the way a public build of
// apps/cellery runs it.

import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { build, type InlineConfig } from 'vite';
import { privateTools } from './private-tools';

/** What every build needs: an entry, and the one copy of Solid the guard counts (a stand-in). */
const BASE: Record<string, string> = {
  'node_modules/solid-js/package.json': JSON.stringify({
    name: 'solid-js',
    type: 'module',
    exports: { '.': './dist/solid.js', './web': './web/dist/web.js' },
  }),
  'node_modules/solid-js/dist/solid.js': 'export const solid = 1;\n',
  'node_modules/solid-js/web/dist/web.js': 'export const web = 1;\n',
  'apps/site/index.html': '<!doctype html>\n<script type="module" src="/src/main.ts"></script>\n',
  'apps/site/src/solid.ts': "import 'solid-js';\nimport 'solid-js/web';\n",
};

export interface Repo {
  /** The repo root; private/ is in it. */
  root: string;
  /** apps/site, the app being built. */
  app: string;
  write(file: string, content: string | Buffer): void;
  remove(): void;
}

/** A repo with these files (paths from its root) on top of BASE. src/main.ts imports ./solid.ts first. */
export function makeRepo(files: Record<string, string | Buffer>): Repo {
  const root = realpathSync.native(mkdtempSync(path.join(tmpdir(), 'tpg-kit-guard-'))).replaceAll('\\', '/');
  const write = (file: string, content: string | Buffer) => {
    const full = path.join(root, file);
    mkdirSync(path.dirname(full), { recursive: true });
    writeFileSync(full, content);
  };
  const main = files['apps/site/src/main.ts'] ?? '';
  for (const [file, content] of Object.entries({ ...BASE, ...files })) write(file, content);
  write('apps/site/src/main.ts', `import './solid.ts';\n${main}`);
  return { root, app: `${root}/apps/site`, write, remove: () => rmSync(root, { recursive: true, force: true }) };
}

/** A public build of the repo's app (or a labs build), written nowhere. Resolves to the error's message, or null. */
export async function buildError(repo: Repo, { mode = 'production', extra = {} as InlineConfig } = {}): Promise<string | null> {
  try {
    await build({
      configFile: false,
      root: repo.app,
      mode,
      logLevel: 'silent',
      plugins: [privateTools({ repoRoot: repo.root })],
      ...extra,
      build: { write: false, outDir: mode === 'labs' ? 'dist-labs' : 'dist', ...extra.build },
    });
    return null;
  } catch (error) {
    return (error as Error).message;
  }
}
