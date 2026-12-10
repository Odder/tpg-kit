// The private-code guard (private-tools.ts), through real Vite builds of small repos under the OS
// temp folder (guard.test-utils.ts). Each case says which layer stops it: "refers to" is the
// source scan or the resolve-time check, "would ship" the output checks.

import { linkSync, mkdirSync, readFileSync, symlinkSync } from 'node:fs';
import type { ConfigEnv, Plugin, UserConfig } from 'vite';
import { afterEach, describe, expect, it } from 'vitest';
import cellery from '../vite.config';
import { buildError, makeRepo, type Repo, standIn } from './guard.test-utils';
import { privateTools } from './private-tools';

const repos: Repo[] = [];
const repo = (files: Record<string, string | Buffer>) => {
  const r = makeRepo(files);
  repos.push(r);
  return r;
};
afterEach(() => {
  for (const r of repos.splice(0)) r.remove();
});

/** Over Vite's inline limit (4 KiB), so it's emitted as a file. */
const BIG = Buffer.alloc(6000, 7);
/** Under it, so Vite would inline it as a data: URI. */
const SMALL = Buffer.from('a small private file, 32 bytes or more, under the inline limit');
const PAGE = '<!doctype html>\n<script type="module" src="/src/main.ts"></script>\n';

const REFERS_TO = /tpg-private-tools.*refers to/s;
const WOULD_SHIP = /tpg-private-tools.*Private code or data would ship in this public build/s;
const CSS_MODULE = /tpg-private-tools.*is a CSS module\. Public code doesn't use CSS modules \(D25/s;

describe('the harness', () => {
  it('a public build of public code passes', async () => {
    expect(await buildError(repo({ 'apps/site/src/main.ts': "console.log('public');\n" }))).toBeNull();
  });

  it('a public import of private/ fails the public build, and a labs build takes it', async () => {
    const files = { 'apps/site/src/main.ts': "import '../../../private/x.ts';\n", 'private/x.ts': 'export const x = 1;\n' };
    expect(await buildError(repo(files))).toMatch(REFERS_TO);
    expect(await buildError(repo(files), { mode: 'labs' })).toBeNull();
  });
});

// A page reading a shell context through its own solid-js import finds the provider only with the
// app's copy. A build shows it: a private tool with a solid-js of its own (private/ installs its own)
// is a second copy unless the app dedupes it.
describe("one copy of Solid: a private tool uses the app's, through the app's resolve.dedupe", () => {
  // private/ installs its own Solid: all three run-time packages, as pnpm lays them out.
  const SECOND_SOLID = {
    'apps/site/src/main.ts': "import tools from 'virtual:tpg-private-tools';\nconsole.log(tools);\n",
    'private/tools/demo/src/tool.ts': "import { solid } from 'solid-js';\nimport { web } from '@solidjs/web';\nexport default { id: 'demo', solid, web };\n",
    ...standIn('private/node_modules', 'solid-js', 2),
    ...standIn('private/node_modules', '@solidjs/signals', 2),
    ...standIn('private/node_modules', '@solidjs/web', 2),
  };
  const env: ConfigEnv = { command: 'build', mode: 'labs', isSsrBuild: false, isPreview: false };
  const dedupe = (cellery as (env: ConfigEnv) => UserConfig)(env).resolve?.dedupe;

  it("apps/cellery's Vite config dedupes solid-js, @solidjs/web and @solidjs/router", () => {
    expect(dedupe).toEqual(['solid-js', '@solidjs/web', '@solidjs/router']);
  });

  it('a labs build fails when a private tool gets its own copy of Solid: each of its three run-time files twice', async () => {
    const error = await buildError(repo(SECOND_SOLID), { mode: 'labs' });
    expect(error).toMatch(/tpg-private-tools.*Not one copy of Solid/s);
    expect(error).toMatch(/solid-js\/dist\/solid\.js is in the module graph 2 times/);
    expect(error).toMatch(/@solidjs\/signals\/dist\/prod\/index\.js is in the module graph 2 times/);
    expect(error).toMatch(/@solidjs\/web\/dist\/web\.js is in the module graph 2 times/);
  });

  it('deduping solid-js alone is not enough: the DOM runtime is its own package, and would still be there twice', async () => {
    const error = await buildError(repo(SECOND_SOLID), { mode: 'labs', extra: { resolve: { dedupe: ['solid-js'] } } });
    expect(error).toMatch(/@solidjs\/web\/dist\/web\.js is in the module graph 2 times/);
    expect(error).not.toMatch(/solid-js\/dist\/solid\.js is in the module graph/);
    expect(error).not.toMatch(/@solidjs\/signals\/dist\/prod\/index\.js is in the module graph/);
  });

  it("and passes with the app's dedupe: the private tool gets the app's copy", async () => {
    expect(await buildError(repo(SECOND_SOLID), { mode: 'labs', extra: { resolve: { dedupe } } })).toBeNull();
  });
});

describe('?raw and ?url imports of CSS: read as the JavaScript Vite writes for them', () => {
  const CSS = 'body { color: red; }\n';

  it('ordinary CSS imported with ?raw or ?url builds (it used to fail: the guard read the JavaScript as CSS)', async () => {
    for (const query of ['raw', 'url', 'inline&raw']) {
      const r = repo({ 'apps/site/src/main.ts': `import css from './a.css?${query}';\nconsole.log(css);\n`, 'apps/site/src/a.css': CSS });
      expect(await buildError(r), query).toBeNull();
    }
  });

  // TypeScript's parser takes `@import '…'` for an import declaration, so a private @import would
  // fail even if ?transform-only were read as JavaScript. These two only a CSS read finds.
  it('?url CSS is still read as CSS (Vite imports it again with ?transform-only): a url() into private/ fails the scan', async () => {
    const r = repo({
      'apps/site/src/main.ts': "import url from './a.css?url';\nconsole.log(url);\n",
      'apps/site/src/a.css': 'body { background: url(../../../private/x.png); }\n',
      'private/x.png': BIG,
    });
    // the source scan's words, not the output check's ("would ship"), which stops the file anyway
    expect(await buildError(r)).toMatch(/apps\/site\/src\/a\.css refers to "\.\.\/\.\.\/\.\.\/private\/x\.png"/);
  });

  it('?url CSS is still read as CSS: a CSS module it @imports is refused (D25)', async () => {
    const r = repo({
      'apps/site/src/main.ts': "import url from './a.css?url';\nconsole.log(url);\n",
      'apps/site/src/a.css': "@import './b.module.css';\nbody { color: red; }\n",
      'apps/site/src/b.module.css': '.m { color: blue; }\n',
    });
    expect(await buildError(r)).toMatch(/apps\/site\/src\/b\.module\.css \(pulled in by apps\/site\/src\/a\.css\) is a CSS module/);
  });

  it('?inline CSS is read as CSS: a private @import in it fails', async () => {
    const r = repo({
      'apps/site/src/main.ts': "import css from './a.css?inline';\nconsole.log(css);\n",
      'apps/site/src/a.css': "@import '../../../private/p.css';\n",
      'private/p.css': '.p { color: blue; }\n',
    });
    expect(await buildError(r)).toMatch(REFERS_TO);
  });

  it('a ?raw or ?url import of a private CSS file still fails', async () => {
    for (const query of ['raw', 'url']) {
      const r = repo({
        'apps/site/src/main.ts': `import css from '../../../private/p.css?${query}';\nconsole.log(css);\n`,
        'private/p.css': '.p { color: blue; }\n',
      });
      expect(await buildError(r), query).toMatch(REFERS_TO);
    }
  });
});

describe('a CSS module that a plain CSS @import pulls in (D25)', () => {
  const module = '.m { color: blue; }\n';

  it('fails the public build, naming the module and what pulled it in (Vite inlines it, so the module graph never shows it)', async () => {
    for (const at of ["@import './b.module.css';", '@import url(./b.module.css);', "@import 'b.module.css';"]) {
      const r = repo({
        'apps/site/src/main.ts': "import './a.css';\n",
        'apps/site/src/a.css': `${at}\nbody { color: red; }\n`,
        'apps/site/src/b.module.css': module,
      });
      const error = await buildError(r);
      expect(error, at).toMatch(CSS_MODULE);
      expect(error, at).toMatch(/apps\/site\/src\/b\.module\.css \(pulled in by apps\/site\/src\/a\.css\) is a CSS module/);
    }
  });

  it('also two @imports down, and from an inline <style>', async () => {
    const chain = repo({
      'apps/site/src/main.ts': "import './a.css';\n",
      'apps/site/src/a.css': "@import './b.css';\n",
      'apps/site/src/b.css': "@import './c.module.css';\n",
      'apps/site/src/c.module.css': module,
    });
    expect(await buildError(chain)).toMatch(/c\.module\.css \(pulled in by apps\/site\/src\/b\.css \(pulled in by apps\/site\/src\/a\.css\)\) is a CSS module/);
    const inline = repo({
      'apps/site/index.html': `${PAGE}<style>@import './src/b.module.css';</style>\n`,
      'apps/site/src/b.module.css': module,
    });
    expect(await buildError(inline)).toMatch(CSS_MODULE);
  });

  it('a plain CSS file pulled in the same way is fine', async () => {
    const r = repo({
      'apps/site/src/main.ts': "import './a.css';\n",
      'apps/site/src/a.css': "@import './b.css';\n",
      'apps/site/src/b.css': '.b { color: blue; }\n',
    });
    expect(await buildError(r)).toBeNull();
  });
});

describe('a file the build read (a plugin names it with this.addWatchFile)', () => {
  // No import and no output leads to the file, so only this layer can stop it. Both shapes of a hook.
  const readers = (file: string): Record<string, Plugin> => ({
    'a hook as a function': {
      name: 'reads-in-transform',
      transform(_code, id) {
        if (id.endsWith('main.ts')) this.addWatchFile(file);
      },
    },
    'a hook as an object': {
      name: 'reads-in-build-start',
      buildStart: {
        handler() {
          this.addWatchFile(file);
        },
      },
    },
  });
  const FILES = {
    'apps/site/index.html': PAGE,
    'apps/site/src/main.ts': 'console.log(1);\n',
    'apps/site/src/notes.txt': 'public\n',
    'private/notes.txt': 'private\n',
  };

  it('fails when the file is private', async () => {
    const r = repo(FILES);
    for (const [shape, reader] of Object.entries(readers(`${r.root}/private/notes.txt`))) {
      const error = await buildError(r, { extra: { plugins: [privateTools({ repoRoot: r.root }), reader] } });
      expect(error, shape).toMatch(WOULD_SHIP);
      expect(error, shape).toMatch(/private\/notes\.txt: the build read it/);
    }
  });

  it('passes when it is public', async () => {
    const r = repo(FILES);
    for (const [shape, reader] of Object.entries(readers(`${r.app}/src/notes.txt`))) {
      expect(await buildError(r, { extra: { plugins: [privateTools({ repoRoot: r.root }), reader] } }), shape).toBeNull();
    }
  });
});

describe('publicDir', () => {
  const PUBLIC_DIR = /tpg-private-tools.*publicDir \(apps\/site\/public\) is copied into the public build as it is/s;

  it("refuses a Windows folder's settings (desktop.ini, any case, at any depth)", async () => {
    for (const file of ['desktop.ini', 'icons/Desktop.INI']) {
      const r = repo({ [`apps/site/public/${file}`]: '[.ShellClassInfo]\r\nIconResource=C:\\Windows\\icon.ico,0\r\n' });
      const error = await buildError(r);
      expect(error, file).toMatch(PUBLIC_DIR);
      expect(error, file).toContain(`apps/site/public/${file}: a Windows folder's settings, which can hold an absolute local path`);
    }
  });

  it('refuses a Windows shortcut, and takes ordinary files (a name that only starts like desktop.ini too)', async () => {
    expect(await buildError(repo({ 'apps/site/public/notes.lnk': 'L\0\0\0' }))).toMatch(/notes\.lnk: a Windows shortcut/);
    const fine = repo({ 'apps/site/public/robots.txt': 'User-agent: *\n', 'apps/site/public/desktop.ini.txt': 'x\n' });
    expect(await buildError(fine)).toBeNull();
  });
});

describe("known limits (D26): each is in private-tools.ts's header, and a build behaves as it says", () => {
  const header = readFileSync(new URL('./private-tools.ts', import.meta.url), 'utf8').split(/\r?\n\r?\n(?=import )/)[0] ?? '';
  const limit = (title: string) => {
    it(`the header lists "${title}"`, () => {
      expect(header).toContain(`//   - ${title}`);
    });
  };

  describe('percent-encoded CSS urls', () => {
    limit('Percent-encoded CSS urls.');
    const css = (body: string, file: Buffer) => ({
      'apps/site/src/main.ts': "import './a.css';\n",
      'apps/site/src/a.css': body,
      'private/x.png': file,
      'private/p.css': '.p { color: blue; }\n',
    });

    it('the scan misses a url() that Vite decodes, and the output checks stop the file', async () => {
      const url = 'body { background: url(../../../priv%61te/x.png); }\n';
      expect(await buildError(repo(css(url, BIG)))).toMatch(/would ship[\s\S]*private\/x\.png \(an asset\)/);
      expect(await buildError(repo(css(url, SMALL)))).toMatch(/would ship[\s\S]*private\/x\.png: Vite was about to inline it/);
    });

    it("Vite doesn't decode an @import, which then loads nothing (Vite fails on it, not the guard)", async () => {
      const error = await buildError(repo(css("@import '../../../priv%61te/p.css';\n", BIG)));
      expect(error).not.toBeNull();
      expect(error).not.toMatch(/tpg-private-tools/);
    });
  });

  describe('HTML entities in attributes', () => {
    limit('HTML entities in attributes');

    it('what Vite loads after decoding one still meets the resolve-time and output checks', async () => {
      const img = repo({ 'apps/site/index.html': `${PAGE}<img src="../../&#112;rivate/x.png">\n`, 'private/x.png': BIG });
      expect(await buildError(img)).toMatch(WOULD_SHIP);
      const script = repo({
        'apps/site/index.html': `${PAGE}<script type="module" src="../../&#112;rivate/x.ts"></script>\n`,
        'private/x.ts': 'export const x = 1;\n',
      });
      // decoded: the spec is the one Vite resolved, so it's the resolve-time check that speaks
      expect(await buildError(script)).toMatch(/index\.html refers to "\.\.\/\.\.\/private\/x\.ts"/);
    });
  });

  describe('a > inside a quoted attribute', () => {
    limit('A `>` inside a quoted attribute');

    it("the scan's tag ends there, and the output checks still stop what Vite loads", async () => {
      const r = repo({ 'apps/site/index.html': `${PAGE}<img alt="a > b" src="../../private/x.png">\n`, 'private/x.png': BIG });
      expect(await buildError(r)).toMatch(WOULD_SHIP);
    });
  });

  describe('runtime URL strings', () => {
    limit('Runtime URL strings');

    it('load nothing at build time, so the build passes and only the text ships', async () => {
      const r = repo({
        'apps/site/src/main.ts': "const url = '../../../private/x.png';\nfetch('/private/x.png');\nconsole.log(url);\n",
        'private/x.png': BIG,
      });
      expect(await buildError(r)).toBeNull();
    });
  });

  describe('what a ?raw file refers to', () => {
    limit('What a `?raw` file refers to.');

    it("builds, and ships the path's text, never the file's content", async () => {
      const r = repo({
        'apps/site/src/main.ts': "import css from './a.css?raw';\nimport ts from './b.ts?raw';\nconsole.log(css, ts);\n",
        'apps/site/src/a.css': "@import '../../../private/p.css';\n",
        'apps/site/src/b.ts': "import '../../../private/x.ts';\n",
        'private/p.css': '.p { color: blue; }\n',
        'private/x.ts': 'export const x = 1;\n',
      });
      expect(await buildError(r)).toBeNull();
    });
  });

  describe('a dist that is a link to dist-labs', () => {
    limit("A `dist` that's a junction or link to `dist-labs`.");

    it('a labs build writes the real dist-labs/ and passes; a dist-labs that is a link is refused', async () => {
      const r = repo({ 'apps/site/dist-labs/.keep': '' });
      symlinkSync(`${r.app}/dist-labs`, `${r.app}/dist`, 'junction');
      expect(await buildError(r, { mode: 'labs' })).toBeNull();
      const linked = repo({ 'apps/site/dist/.keep': '' });
      symlinkSync(`${linked.app}/dist`, `${linked.app}/dist-labs`, 'junction');
      expect(await buildError(linked, { mode: 'labs' })).toMatch(/a labs build holds private code/);
    });
  });

  describe('a global postcss-modules config', () => {
    // A postcss config with the postcss-modules plugin (not a dependency here), so no build shows it.
    limit('A global postcss-modules config');
  });

  describe('hard links', () => {
    limit("Hard links the other way round, and where the guard doesn't look.");
    const main = "import url from './x.png?url';\nconsole.log(url);\n";

    it('a public file hard-linked to a private one is private (control)', async () => {
      const r = repo({ 'apps/site/src/main.ts': main, 'private/x.png': BIG });
      linkSync(`${r.root}/private/x.png`, `${r.app}/src/x.png`);
      expect(await buildError(r)).toMatch(/apps\/site\/src\/x\.png, a hard link to private\/x\.png/);
    });

    it('so is a public file that private/ holds a hard link to, though it was public first: the build fails', async () => {
      const r = repo({ 'apps/site/src/main.ts': main, 'apps/site/src/x.png': BIG });
      mkdirSync(`${r.root}/private`, { recursive: true });
      linkSync(`${r.app}/src/x.png`, `${r.root}/private/x.png`);
      expect(await buildError(r)).toMatch(/apps\/site\/src\/x\.png, a hard link to private\/x\.png/);
    });

    it('a hard link to a file in private/node_modules/ is not recognised', async () => {
      const r = repo({ 'apps/site/src/main.ts': main, 'private/node_modules/some-package/x.png': BIG });
      linkSync(`${r.root}/private/node_modules/some-package/x.png`, `${r.app}/src/x.png`);
      expect(await buildError(r)).toBeNull();
    });
  });
});
