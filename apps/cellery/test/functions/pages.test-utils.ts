// The site's Pages Functions as Cloudflare Pages runs them: a functions/ folder compiled by
// `wrangler pages functions build` (the catalog's wrangler, with its metrics, error reports and update
// check off: nothing leaves the machine), run on Miniflare (workerd, so HTMLRewriter is the real one).
// Miniflare runs in a process of its own (pages-host.mjs says why). Two things around the Functions
// are the tests': ASSETS, the static site behind next(), answers with the shell (index.html with the
// site's head, vite/site-head.ts) or an asset; and every fetch the Functions make goes to
// `outbound`, a function here (a throw there drops the connection: the Function's fetch rejects, as
// on a network failure). The tests run the site's functions/ through this file.

import { execFile, fork } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { headTags } from '../../vite/site-head';

const HERE = dirname(fileURLToPath(import.meta.url));

/** The site's Functions. */
export const FUNCTIONS_DIR = resolve(HERE, '../../functions');

/**
 * The runtime's date. A Pages project sets its own in the dashboard (the deploy's); nothing
 * these Functions use depends on it.
 */
export const COMPATIBILITY_DATE = '2025-01-01';

/** wrangler's environment: no metrics, no error reports, no banner (and so no update check). */
const WRANGLER_ENV = { WRANGLER_SEND_METRICS: 'false', WRANGLER_SEND_ERROR_REPORTS: 'false', WRANGLER_HIDE_BANNER: 'true', WRANGLER_LOG: 'warn' };

/** `wrangler pages functions build` over a functions/ folder: the Worker's one ES module, as text. */
export async function buildFunctions(functionsDir: string = FUNCTIONS_DIR): Promise<string> {
  const require = createRequire(join(HERE, '../../package.json'));
  const bin = join(dirname(require.resolve('wrangler/package.json')), 'bin', 'wrangler.js');
  // wrangler keeps its scratch files under its working folder's .wrangler/: a temporary one.
  const work = mkdtempSync(join(tmpdir(), 'cellery-functions-'));
  try {
    const outdir = join(work, 'out');
    await promisify(execFile)(
      process.execPath,
      [bin, 'pages', 'functions', 'build', functionsDir, '--outdir', outdir, '--compatibility-date', COMPATIBILITY_DATE],
      {
        cwd: work,
        env: { ...process.env, ...WRANGLER_ENV },
      },
    );
    return readFileSync(join(outdir, 'index.js'), 'utf8');
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

/** The shell the site serves for every page: index.html's head as the build writes it. */
export function shellHtml(): string {
  const attr = (v: string) => v.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
  const tags = headTags()
    .map((t) => {
      const attrs = Object.entries(t.attrs ?? {})
        .map(([k, v]) => ` ${k}="${attr(String(v))}"`)
        .join('');
      return t.tag === 'title' ? `<title>${String(t.children)}</title>` : `<${t.tag}${attrs}>`;
    })
    .join('\n    ');
  return `<!DOCTYPE html>\n<html lang="en">\n  <head>\n    <meta charset="UTF-8" />\n    ${tags}\n  </head>\n  <body>\n    <div id="root"></div>\n  </body>\n</html>\n`;
}

/**
 * What the static site answers (ASSETS): the shell for a page, with the validators and the
 * Cache-Control Pages sends it with; under /assets/, a script, or the shell for a name no build has
 * (the SPA rewrite). A test asks for something else with the `x-test-asset` request header: `json`
 * (a non-HTML answer), `html-404` (the shell, as a 404) or `bare-html` (a page without the tags).
 */
export function assets(request: Request): Response {
  const url = new URL(request.url);
  const ask = request.headers.get('x-test-asset');
  const shell = (status = 200, body = shellHtml()) =>
    new Response(request.method === 'HEAD' ? null : body, {
      status,
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'public, max-age=0, must-revalidate',
        ETag: '"shell-etag"',
        'Last-Modified': 'Wed, 01 Jan 2025 00:00:00 GMT',
      },
    });
  if (ask === 'json') return new Response('{"a":1}', { headers: { 'Content-Type': 'application/json' } });
  if (ask === 'html-404') return shell(404);
  if (ask === 'bare-html') return shell(200, '<!DOCTYPE html><html><head></head><body></body></html>');
  if (url.pathname === '/assets/app.js')
    return new Response('export {};', { headers: { 'Content-Type': 'text/javascript', 'Cache-Control': 'public, max-age=31536000, immutable' } });
  return shell();
}

export interface StartOptions {
  /** The built Functions (buildFunctions). */
  script: string;
  /** The Pages project's environment variables. */
  vars?: Record<string, string>;
  /** Every request the Functions make; throw for a network failure. */
  outbound(request: Request): Promise<Response>;
}

export interface RunningPages {
  /** A request to the site, answered as a Node Response. */
  fetch(request: Request): Promise<Response>;
  dispose(): Promise<void>;
}

const bodiless = (method: string, status: number) => method === 'HEAD' || status === 204 || status === 304;

/** An HTTP server on a free local port that answers with `handle`; a throw drops the connection. */
async function serve(handle: (request: Request) => Response | Promise<Response>): Promise<{ address: string; server: Server }> {
  // The proxy style sends no Host header.
  const server = createServer({ requireHostHeader: false }, async (req: IncomingMessage, res: ServerResponse) => {
    res.on('error', () => {}); // the Function stopped waiting (its timeout): nothing to tell
    res.sendDate = false;
    try {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(chunk as Buffer);
      const headers: [string, string][] = [];
      for (let i = 0; i < req.rawHeaders.length; i += 2) headers.push([req.rawHeaders[i], req.rawHeaders[i + 1]]);
      const method = req.method ?? 'GET';
      // The proxy style: the request line holds the whole URL.
      const request = new Request(req.url ?? '/', { method, headers, body: method === 'GET' || method === 'HEAD' ? undefined : Buffer.concat(chunks) });
      const answer = await handle(request);
      const body = bodiless(method, answer.status) ? null : Buffer.from(await answer.arrayBuffer());
      // With its length, so Node doesn't send it chunked.
      const length: [string, string][] = body && !answer.headers.has('content-length') ? [['content-length', String(body.length)]] : [];
      res.writeHead(answer.status, [...answer.headers, ...length].flat());
      res.end(body ?? undefined);
    } catch {
      res.socket?.destroy();
    }
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  return { address: `127.0.0.1:${(server.address() as AddressInfo).port}`, server };
}

interface HostMessage {
  type: 'ready' | 'failed' | 'answer';
  id?: number;
  error?: string;
  status?: number;
  statusText?: string;
  headers?: [string, string][];
  body?: string;
}

/** The site on Miniflare: the Functions in front, ASSETS behind them. */
export async function startPages(options: StartOptions): Promise<RunningPages> {
  const assetServer = await serve(assets);
  // A network failure goes back as a marked answer, which the host's outbound Worker turns into a
  // rejected fetch (pages-host.mjs).
  const outboundServer = await serve(async (request) => {
    try {
      return await options.outbound(request);
    } catch {
      return new Response(null, { status: 204, headers: { 'x-tpg-network-failure': '1' } });
    }
  });
  // No Node flags: vitest's export conditions stay out of the host (pages-host.mjs).
  const host = fork(join(HERE, 'pages-host.mjs'), [], { execArgv: [], stdio: ['ignore', 'inherit', 'inherit', 'ipc'] });
  const pending = new Map<number, (m: HostMessage) => void>();
  let ready: ((m: HostMessage) => void) | undefined;
  host.on('message', (m: HostMessage) => {
    if (m.type === 'answer' && m.id !== undefined) pending.get(m.id)?.(m);
    else ready?.(m);
  });
  const started = await new Promise<HostMessage>((done) => {
    ready = done;
    host.send({
      type: 'start',
      script: options.script,
      vars: options.vars ?? {},
      compatibilityDate: COMPATIBILITY_DATE,
      assets: assetServer.address,
      outbound: outboundServer.address,
    });
  });
  if (started.type !== 'ready') throw new Error(`Miniflare didn't start: ${started.error}`);
  let next = 0;
  return {
    async fetch(request) {
      const id = next++;
      const body = request.method === 'GET' || request.method === 'HEAD' ? null : Buffer.from(await request.arrayBuffer()).toString('base64');
      const m = await new Promise<HostMessage>((done) => {
        pending.set(id, done);
        host.send({ type: 'fetch', id, url: request.url, method: request.method, headers: [...request.headers], body });
      });
      pending.delete(id);
      if (m.error) throw new Error(m.error);
      const bytes = bodiless(request.method, m.status ?? 200) ? null : Buffer.from(m.body ?? '', 'base64');
      return new Response(bytes, { status: m.status, statusText: m.statusText, headers: m.headers });
    },
    async dispose() {
      const exited = new Promise((done) => host.once('exit', done));
      host.send({ type: 'stop' });
      await exited;
      for (const { server } of [assetServer, outboundServer]) server.closeAllConnections();
      await Promise.all([assetServer, outboundServer].map(({ server }) => new Promise((done) => server.close(done))));
    },
  };
}
