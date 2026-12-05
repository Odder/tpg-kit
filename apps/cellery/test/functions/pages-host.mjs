// Miniflare for pages.test-utils.ts, in a process of its own: vitest runs this app's tests with the
// `browser` export condition (Solid's browser build, tooling/vitest/solid.ts), under which Miniflare's
// `ws` is its browser stub. The parent forks this file with no Node flags and talks to it over IPC:
//   { type: 'start', script, vars, compatibilityDate, assets, outbound }  →  { type: 'ready' }
//   { type: 'fetch', id, url, method, headers, body }                    →  { type: 'answer', id, … }
//   { type: 'stop' }                                                      →  exits once disposed
// ASSETS and every fetch the Functions make go to the parent's two HTTP servers (`assets`,
// `outbound`: host:port), in the HTTP proxy style, so the request line carries the whole URL.

import { convertV4MiniflareOptions, Miniflare } from 'miniflare';

/** HttpOptions_Style.PROXY: the request line holds the full URL. */
const PROXY = 1;

let mf;
let stopping = false;

/** Miniflare's own headers (mf-…) and the hop-by-hop ones: not what the site answered. */
const HOP = /^(mf-|transfer-encoding$|connection$|keep-alive$)/i;

const send = (message) => process.send?.(message);

async function start({ script, vars, compatibilityDate, assets, outbound }) {
  mf = new Miniflare(
    convertV4MiniflareOptions({
      workers: [
        {
          name: 'site',
          modules: true,
          script,
          compatibilityDate,
          bindings: vars,
          serviceBindings: { ASSETS: { external: { address: assets, http: { style: PROXY } } } },
          outboundService: 'outbound',
        },
        // Miniflare 5 takes a Worker as the outbound service, not an address: this one hands every
        // request to the parent's server. A network failure there comes back as a marked answer
        // (pages.test-utils.ts), and the fetch of a closed port rejects the site's fetch in its place:
        // workerd sends a GET again when its connection drops, so the parent can't just drop it.
        {
          name: 'outbound',
          modules: true,
          script: `export default {
  async fetch(request, env) {
    const answer = await env.PARENT.fetch(request);
    if (answer.headers.has('x-tpg-network-failure')) return env.CLOSED.fetch('http://closed.invalid/');
    return answer;
  },
};`,
          compatibilityDate,
          serviceBindings: {
            PARENT: { external: { address: outbound, http: { style: PROXY } } },
            CLOSED: { external: { address: '127.0.0.1:1', http: {} } },
          },
        },
      ],
      // workerd reports a dropped connection (the parent's network failures) on stderr: expected.
      handleStructuredLogs({ level, message }) {
        if (!/disconnected|Network connection lost|refused|ConnectEx|jsgInternalError|stack: |aborted/i.test(message))
          (level === 'error' || level === 'warn' ? process.stderr : process.stdout).write(`${message}
`);
      },
    }),
  );
  await mf.ready;
  send({ type: 'ready' });
}

async function answer({ id, url, method, headers, body }) {
  try {
    const init = { method, headers, redirect: 'manual' };
    if (body !== null) init.body = Buffer.from(body, 'base64');
    const res = await mf.dispatchFetch(url, init);
    const bytes = Buffer.from(await res.arrayBuffer());
    send({
      type: 'answer',
      id,
      status: res.status,
      statusText: res.statusText,
      headers: [...res.headers].filter(([k]) => !HOP.test(k)),
      body: bytes.toString('base64'),
    });
  } catch (error) {
    send({ type: 'answer', id, error: String(error?.stack ?? error) });
  }
}

async function stop() {
  if (stopping) return;
  stopping = true;
  await mf?.dispose();
  // Let the process end on its own once the channel is closed (process.exit can trip libuv on Windows).
  if (process.connected) process.disconnect();
}

process.on('message', (message) => {
  if (message.type === 'start') start(message).catch((error) => send({ type: 'failed', error: String(error?.stack ?? error) }));
  else if (message.type === 'fetch') answer(message);
  else if (message.type === 'stop') stop();
});
// The parent went away without a word: don't leave workerd running.
process.on('disconnect', stop);
