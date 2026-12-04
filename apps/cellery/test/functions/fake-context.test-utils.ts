// The two Pages Functions that need no Workers runtime, played on fake contexts: what
// functions/assets/[[path]].ts and functions/challonge/[slug].ts answer for each case, as plain data.
// fake-context.equivalence.test.ts plays them and compares with the golden.
//
// The Challonge cases ask for the tournaments the tournament page knows by their place in
// @tpg-kit/bracket's TOURNAMENTS, and every answer is written with their slugs masked
// (`<tournament 0>`), so the golden holds no slug.

import { TOURNAMENTS } from '@tpg-kit/bracket';

/** A Function as both files export it: one handler of a fake context. */
export type PagesHandler = (context: never) => Promise<Response>;

/** A Response as the golden holds it. */
export interface Answer {
  status: number;
  headers: [string, string][];
  body: string;
}

const MASKS = TOURNAMENTS.map((t, i) => [t.slug, `<tournament ${i}>`] as const).sort((a, b) => b[0].length - a[0].length);

/** A string with every known tournament slug masked. */
export function mask(text: string): string {
  let out = text;
  for (const [slug, label] of MASKS) out = out.split(slug).join(label);
  return out;
}

async function answerOf(res: Response): Promise<Answer> {
  return { status: res.status, headers: [...res.headers].map(([k, v]) => [k, mask(v)]), body: mask(await res.text()) };
}

// ─── functions/assets/[[path]].ts ───

export interface AssetCase {
  id: string;
  /** What the site answers for the asset (context.next()): status, content type (none: no header), body. */
  next: { status: number; type?: string; body: string };
}

export const ASSET_CASES: AssetCase[] = [
  { id: 'a JS asset passes', next: { status: 200, type: 'text/javascript', body: 'export const a = 1;' } },
  { id: 'a CSS asset passes', next: { status: 200, type: 'text/css; charset=utf-8', body: 'body{margin:0}' } },
  { id: 'a WASM asset passes', next: { status: 200, type: 'application/wasm', body: 'wasm' } },
  { id: 'a font passes', next: { status: 200, type: 'font/woff2', body: 'woff2' } },
  { id: 'an image passes', next: { status: 200, type: 'image/png', body: 'png' } },
  { id: 'an answer without a content type passes', next: { status: 200, body: 'bytes' } },
  { id: "the SPA rewrite's HTML becomes a 404", next: { status: 200, type: 'text/html; charset=utf-8', body: '<!DOCTYPE html><html></html>' } },
  { id: 'plain text/html becomes a 404', next: { status: 200, type: 'text/html', body: '<html></html>' } },
  { id: 'an upper-case TEXT/HTML passes (the check is case-sensitive)', next: { status: 200, type: 'TEXT/HTML', body: '<html></html>' } },
  { id: 'XHTML passes', next: { status: 200, type: 'application/xhtml+xml', body: '<html></html>' } },
  { id: 'a 404 HTML page passes', next: { status: 404, type: 'text/html', body: 'Not here' } },
  { id: 'a 304 passes', next: { status: 304, type: 'text/html', body: '' } },
  { id: 'a 500 passes', next: { status: 500, type: 'text/plain', body: 'a server error' } },
];

/** What the assets Function answers for a case, and whether it passed the site's answer on as it was. */
export async function assetAnswer(onRequest: PagesHandler, c: AssetCase): Promise<Answer & { passedThrough: boolean }> {
  const bodiless = c.next.status === 304;
  const next = new Response(bodiless ? null : c.next.body, { status: c.next.status, headers: c.next.type ? { 'Content-Type': c.next.type } : {} });
  if (!c.next.type) next.headers.delete('content-type');
  const res = await onRequest({ next: async () => next } as never);
  return { passedThrough: res === next, ...(await answerOf(res)) };
}

// ─── functions/challonge/[slug].ts ───

export interface ChallongeCase {
  id: string;
  /** params.slug: a tournament's place in TOURNAMENTS ({ tournament: i }), or the value itself. */
  slug: { tournament: number } | { tournament: number; asArray: true } | string | string[] | undefined;
  /** Challonge's answer: its status and body, or a network failure. Default 200 and a module page. */
  upstream?: { status: number; body?: string } | 'fail';
}

const tournamentCases = TOURNAMENTS.map((_, i): ChallongeCase => ({ id: `tournament ${i}: relayed`, slug: { tournament: i } }));

export const CHALLONGE_CASES: ChallongeCase[] = [
  ...tournamentCases,
  { id: 'tournament 0: the slug as an array, the first one counts', slug: { tournament: 0, asArray: true } },
  { id: 'tournament 0: a 404 upstream is relayed', slug: { tournament: 0 }, upstream: { status: 404, body: 'Not Found' } },
  { id: 'tournament 0: a 500 upstream is relayed', slug: { tournament: 0 }, upstream: { status: 500, body: 'Server error' } },
  { id: 'tournament 0: a 429 upstream is relayed', slug: { tournament: 0 }, upstream: { status: 429, body: '' } },
  { id: 'tournament 0: a network failure is a 502', slug: { tournament: 0 }, upstream: 'fail' },
  { id: 'a slug not on the list is a 404, never fetched', slug: 'player-a-cup' },
  { id: 'an upper-case copy of a listed slug is a 404', slug: 'UPPER-CASE' },
  { id: 'a path is a 404', slug: '../player-a-cup' },
  { id: 'no slug is a 404', slug: undefined },
  { id: 'an empty slug is a 404', slug: '' },
  { id: 'an empty array is a 404', slug: [] },
];

/** The slug a case's context carries. */
function slugOf(c: ChallongeCase): string | string[] | undefined {
  const s = c.slug;
  if (s === undefined || typeof s === 'string' || Array.isArray(s)) {
    if (s === 'UPPER-CASE') return TOURNAMENTS[0].slug.toUpperCase();
    return s;
  }
  const slug = TOURNAMENTS[s.tournament].slug;
  return 'asArray' in s ? [slug, 'player-a-cup'] : slug;
}

/** What the Challonge Function answers for a case, with every fetch it made (fetch is replaced for the call). */
export async function challongeAnswer(
  onRequestGet: PagesHandler,
  c: ChallongeCase,
): Promise<Answer & { fetched: { url: string; headers: [string, string][] }[] }> {
  const fetched: { url: string; headers: [string, string][] }[] = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    fetched.push({ url: mask(url), headers: [...new Headers(init?.headers)].map(([k, v]) => [k, mask(v)]) });
    const up = c.upstream ?? { status: 200, body: `<html><body>the module page of ${url}</body></html>` };
    if (up === 'fail') throw new TypeError('fetch failed');
    return new Response(up.body ?? '', { status: up.status, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Set-Cookie': 'upstream=1' } });
  }) as typeof fetch;
  try {
    const res = await onRequestGet({ params: { slug: slugOf(c) } } as never);
    return { fetched, ...(await answerOf(res)) };
  } finally {
    globalThis.fetch = realFetch;
  }
}
