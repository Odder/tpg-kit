#!/usr/bin/env node
// The parity pass (D69): for a list of GETs, does the preview Worker answer as
// production's does? It asks both the same GETs and compares each answer's status and the SHA-256
// of its body. It prints, per request, only its number in the list and "equal" or "different", then
// a count: never a body, a path, a header or the token. The owner runs it, or the orchestrator does
// with the owner's go-ahead; agents run it only against the tests' mock (test/parity.test.ts).
//
//   PARITY_TOKEN=<a Discord token> pnpm --filter worker run parity --preview <url> --production <url> --list <file>
//
//   --preview, --production  the two Workers' addresses (https; http only on localhost), different
//   --list                   a file of paths, one a line (`/csvs`, `/leaderboards/<slug>/meta`);
//                            blank lines and lines starting with # are skipped
//   PARITY_TOKEN             optional: sent as the bearer to both, for the signed-in GETs. Use an
//                            account that owns nothing and moderates nothing. Read from the
//                            environment only, so it's in no command line or shell history
//
// Every request is a GET, sent once to each, following no redirect (a 302 is compared as it is).
// Exit code: 0 all equal, 1 any different (or unanswered), 2 refused before asking anything.

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** An address the script asks: https, or http on this machine (the tests). */
function workerOrigin(value, name) {
  let url;
  try {
    url = new URL(value);
  } catch {
    return { problem: `--${name} isn't a URL` };
  }
  const local = url.hostname === 'localhost' || url.hostname === '127.0.0.1' || url.hostname.endsWith('.localhost');
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) return { problem: `--${name} must be https` };
  if (url.pathname !== '/' || url.search || url.hash || url.username || url.password)
    return { problem: `--${name} is a Worker's address: an origin, nothing after it` };
  return { origin: url.origin };
}

/** The list's paths, or the first line that isn't one (by its number: its text isn't shown). */
export function parseList(text) {
  const paths = [];
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line || line.startsWith('#')) continue;
    if (!line.startsWith('/') || line.startsWith('//') || /\s/.test(line) || line.includes('\\'))
      return { problem: `line ${i + 1} of the list isn't a path on the Worker` };
    paths.push(line);
  }
  if (!paths.length) return { problem: 'the list holds no path' };
  return { paths };
}

/** The arguments, checked: the two origins and the list's file, or what's wrong. */
export function parseArgs(argv) {
  const o = {};
  const args = argv.filter((a) => a !== '--');
  for (let i = 0; i < args.length; i++) {
    const [name, inline] = args[i].includes('=') ? [args[i].slice(0, args[i].indexOf('=')), args[i].slice(args[i].indexOf('=') + 1)] : [args[i], undefined];
    const key = { '--preview': 'preview', '--production': 'production', '--list': 'list' }[name];
    if (!key) return { problem: `${name} isn't an option (--preview, --production, --list)` };
    const value = inline ?? args[++i];
    if (value === undefined || value === '') return { problem: `${name} needs a value` };
    if (o[key] !== undefined) return { problem: `${name} is given twice` };
    o[key] = value;
  }
  for (const key of ['preview', 'production', 'list']) if (o[key] === undefined) return { problem: `--${key} is missing` };
  const preview = workerOrigin(o.preview, 'preview');
  if (preview.problem) return preview;
  const production = workerOrigin(o.production, 'production');
  if (production.problem) return production;
  if (preview.origin === production.origin) return { problem: '--preview and --production are the same Worker' };
  return { preview: preview.origin, production: production.origin, list: o.list };
}

/** An answer as the comparison reads it: its status and its body's SHA-256. Null when there was none. */
async function answerOf(fetch, url, token) {
  try {
    const res = await fetch(url, { method: 'GET', headers: token ? { Authorization: `Bearer ${token}` } : {}, redirect: 'manual' });
    const body = new Uint8Array(await res.arrayBuffer());
    return `${res.status} ${createHash('sha256').update(body).digest('hex')}`;
  } catch {
    return null;
  }
}

/**
 * Each path asked of both Workers, in order: `equal` when both answered with the same status and the
 * same body, else `different`.
 * @param {{ preview: string, production: string, paths: string[], token?: string, fetch?: typeof fetch }} o
 */
export async function compare({ preview, production, paths, token, fetch = globalThis.fetch }) {
  const out = [];
  for (const path of paths) {
    const [a, b] = [await answerOf(fetch, `${preview}${path}`, token), await answerOf(fetch, `${production}${path}`, token)];
    out.push(a !== null && a === b ? 'equal' : 'different');
  }
  return out;
}

/**
 * The command line: the exit code. Everything it prints goes to `print`, one line at a time.
 * @param {string[]} argv
 * @param {{ fetch?: typeof fetch, env?: Record<string, string | undefined>, read?: (file: string) => string, print?: (line: string) => void }} [o]
 */
export async function main(argv, { fetch = globalThis.fetch, env = process.env, read = (f) => readFileSync(f, 'utf8'), print = (l) => console.log(l) } = {}) {
  const args = parseArgs(argv);
  if (args.problem) {
    print(`parity refused: ${args.problem}.`);
    return 2;
  }
  let text;
  try {
    text = read(args.list);
  } catch {
    print("parity refused: the list can't be read.");
    return 2;
  }
  const list = parseList(text);
  if (list.problem) {
    print(`parity refused: ${list.problem}.`);
    return 2;
  }
  const token = env.PARITY_TOKEN || undefined;
  const verdicts = await compare({ preview: args.preview, production: args.production, paths: list.paths, token, fetch });
  verdicts.forEach((v, i) => print(`#${i + 1} ${v}`));
  const different = verdicts.filter((v) => v !== 'equal').length;
  print(`${verdicts.length - different} equal, ${different} different, of ${verdicts.length}${token ? ', signed in' : ', signed out'}.`);
  return different ? 1 : 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exit(await main(process.argv.slice(2)));
}
