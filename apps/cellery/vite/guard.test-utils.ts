// For the guard's tests: a small repo under the OS temp folder (an app in apps/site, a private/
// folder, a stand-in Solid), built with Vite and the guard, the way a public build of
// apps/cellery runs it.

import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { build, type InlineConfig } from 'vite';
import { privateTools } from './private-tools';

/**
 * A stand-in for one of Solid's packages under `dir`, with the entry file the guard counts, exporting
 * `<name> = <value>`. solid-js imports @solidjs/signals, as the real one does.
 */
export function standIn(dir: string, pkg: keyof typeof ENTRIES, value: number): Record<string, string> {
  const { file, name } = ENTRIES[pkg];
  return {
    [`${dir}/${pkg}/package.json`]: JSON.stringify({ name: pkg, type: 'module', exports: { '.': `./${file}` } }),
    [`${dir}/${pkg}/${file}`]: `${pkg === 'solid-js' ? "import '@solidjs/signals';\n" : ''}export const ${name} = ${value};\n`,
  };
}
const ENTRIES = {
  'solid-js': { file: 'dist/solid.js', name: 'solid' },
  '@solidjs/signals': { file: 'dist/prod/index.js', name: 'signals' },
  '@solidjs/web': { file: 'dist/web.js', name: 'web' },
} as const;

/** What every build needs: an entry, and the one copy of Solid the guard counts (stand-ins). */
const BASE: Record<string, string> = {
  ...standIn('node_modules', 'solid-js', 1),
  ...standIn('node_modules', '@solidjs/signals', 1),
  ...standIn('node_modules', '@solidjs/web', 1),
  'apps/site/index.html': '<!doctype html>\n<script type="module" src="/src/main.ts"></script>\n',
  'apps/site/src/solid.ts': "import 'solid-js';\nimport '@solidjs/web';\n",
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
