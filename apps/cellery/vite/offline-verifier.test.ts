// The offline verifier's plugin (vite/offline-verifier.ts): which Worker each build's file reads, the
// dev server's /verify.html (built once, then served; 500 and a retry when the build fails), the
// build's copy beside the site's files, after everything else, and one real
// build of apps/verify through it.
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Connect, ResolvedConfig } from 'vite';
import { afterAll, describe, expect, it } from 'vitest';
import { SITE_META } from '../src/site.meta';
import { buildVerifier, offlineVerifier, serveVerifier, verifierWorker } from './offline-verifier';

const dirs: string[] = [];
const scratch = () => {
  const d = mkdtempSync(join(tmpdir(), 'cellery-verifier-'));
  dirs.push(d);
  return d;
};
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

/** A fake build: writes a verify.html naming its Worker, and counts its runs; fails while `fail` says so. */
function fakeBuild(state = { runs: 0, fail: false }) {
  return Object.assign(
    async (outDir: string, worker: string | null) => {
      state.runs++;
      if (state.fail) throw new Error('synthetic build failure');
      writeFileSync(join(outDir, 'verify.html'), `<!-- verifier for ${worker} -->`);
    },
    { state },
  );
}

/** One request through a middleware: the status, the Content-Type, the body, or `next` when it passes. */
function request(handler: Connect.NextHandleFunction, url: string): Promise<{ status: number; type: string | undefined; body: string } | 'next'> {
  return new Promise((done) => {
    const headers: Record<string, string> = {};
    const res = {
      statusCode: 200,
      setHeader: (k: string, v: string) => {
        headers[k.toLowerCase()] = v;
      },
      end(body: string | Buffer) {
        done({ status: this.statusCode, type: headers['content-type'], body: String(body) });
      },
    };
    handler({ url } as Connect.IncomingMessage, res as never, () => done('next'));
  });
}

describe("each build's Worker", () => {
  it("none on the mock (the dev server, the tests, a plain or labs build); the preview's and production's on theirs", () => {
    for (const mode of ['development', 'production', 'labs', 'test']) expect(verifierWorker(mode)).toBeNull();
    expect(verifierWorker('production-worker')).toBe(SITE_META.workers.production);
    expect(verifierWorker('preview')).toBe(SITE_META.workers.preview || null);
  });
});

describe("the dev server's /verify.html", () => {
  it('is built on the first request, once, and served as HTML; other paths pass', async () => {
    const dir = scratch();
    const build = fakeBuild();
    const handler = serveVerifier(dir, null, build);
    expect(await request(handler, '/verify')).toBe('next');
    expect(await request(handler, '/verify.html.map')).toBe('next');
    expect(build.state.runs).toBe(0);
    for (const url of ['/verify.html', '/verify.html?c=Draw1', '/some/where/verify.html']) {
      expect(await request(handler, url)).toEqual({ status: 200, type: 'text/html; charset=utf-8', body: '<!-- verifier for null -->' });
    }
    expect(build.state.runs).toBe(1);
  });

  it('answers 500 with the error when the build fails, and builds again on the next request', async () => {
    const dir = scratch();
    const build = fakeBuild({ runs: 0, fail: true });
    const handler = serveVerifier(dir, 'https://worker.site.test', build);
    expect(await request(handler, '/verify.html')).toEqual({
      status: 500,
      type: 'text/plain; charset=utf-8',
      body: 'Building the offline verifier failed:\nsynthetic build failure',
    });
    build.state.fail = false;
    expect(await request(handler, '/verify.html')).toMatchObject({ status: 200, body: '<!-- verifier for https://worker.site.test -->' });
    expect(build.state.runs).toBe(2);
  });
});

describe('the plugin', () => {
  const resolved = (command: 'build' | 'serve', mode: string, root: string, outDir = 'dist') =>
    ({ command, mode, root, build: { outDir, ssr: false } }) as unknown as ResolvedConfig;
  const hook = (p: ReturnType<typeof offlineVerifier>) => p.closeBundle as { order: string; sequential: boolean; handler: (error?: Error) => Promise<void> };

  it("writes the file into the build's folder, for the mode's Worker, last (after the service worker's precache list)", async () => {
    const root = scratch();
    const dist = join(root, 'dist');
    const build = fakeBuild();
    const plugin = offlineVerifier({ build });
    (plugin.configResolved as (c: ResolvedConfig) => void)(resolved('build', 'production-worker', root));
    expect(hook(plugin).order).toBe('post');
    expect(hook(plugin).sequential).toBe(true);
    await hook(plugin).handler(); // no build folder: the site's build wrote nothing
    expect(build.state.runs).toBe(0);
    mkdirSync(dist);
    await hook(plugin).handler(new Error('the site build failed'));
    expect(build.state.runs).toBe(0);
    await hook(plugin).handler();
    expect(readFileSync(join(dist, 'verify.html'), 'utf8')).toBe(`<!-- verifier for ${SITE_META.workers.production} -->`);
  });

  it('does nothing after a dev server or an SSR build', async () => {
    const root = scratch();
    const build = fakeBuild();
    for (const config of [resolved('serve', 'development', root), { ...resolved('build', 'production', root), build: { outDir: root, ssr: true } }]) {
      const plugin = offlineVerifier({ build });
      (plugin.configResolved as (c: ResolvedConfig) => void)(config as ResolvedConfig);
      await hook(plugin).handler();
    }
    expect(build.state.runs).toBe(0);
  });
});

describe('a real build of apps/verify', () => {
  it('writes one verify.html beside what is there, reading the given Worker', async () => {
    const dir = scratch();
    writeFileSync(join(dir, 'index.html'), '<!-- the site -->');
    await buildVerifier(dir, 'https://worker.site.test');
    expect(readdirSync(dir).sort()).toEqual(['index.html', 'verify.html']);
    const html = readFileSync(join(dir, 'verify.html'), 'utf8');
    expect(html).toContain('<script id="fairdraw-contract" type="application/json">null</script>');
    expect(html).toContain('https://worker.site.test');
    expect(readFileSync(join(dir, 'index.html'), 'utf8')).toBe('<!-- the site -->');
  });
});
