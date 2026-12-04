// Per-board link previews for /leaderboard/:slug.
//
// The board page is a client-rendered SPA route: a crawler (Discord, Slack,
// iMessage, X) never runs our JS, so every shared board link unfurled as the
// same generic "Cellery's TPG Tools" card no matter which competition it
// pointed at. This Cloudflare Pages Function sits in front of the board URLs,
// asks the Worker for that board's metadata, and rewrites the <title> and the
// OG/Twitter tags in the HTML shell on the way out. Nothing else changes — the
// same index.html, the same headers, the same SPA boots and takes over.
//
// Privacy: the metadata is fetched anonymously, so a private or list-only board
// 404s here exactly as it does for any stranger, and a board published to a
// Discord server is refused (members only), so the generic tags stay. Pasting
// such a link never leaks its title.
//
// Failure is always "leave the shell alone": unknown slug, Worker down, slow
// response, non-HTML — the untouched response goes out. This can improve a
// preview, never break a page load.
//
// The tags it writes come from @tpg-kit/board (its page-meta.ts), shared with
// the board page's own document.title so the two never drift.

import { boardPageDescription, boardPageTitle, parseBoardPath } from '@tpg-kit/board';
import { SITE_META } from '../../src/site.meta';

// The bits of the Workers runtime this file uses. Declared locally so it needs
// no type package — tsconfig.functions.json compiles functions/ with the DOM's types.
interface Rewriter {
  on(selector: string, handlers: { element(el: RewriterElement): void }): Rewriter;
  transform(response: Response): Response;
}
interface RewriterElement {
  setAttribute(name: string, value: string): void;
  setInnerContent(content: string): void;
}
declare const HTMLRewriter: { new (): Rewriter };

interface PagesContext {
  request: Request;
  env: { CSV_API_URL?: string };
  next(): Promise<Response>;
}

/** The Worker that serves published boards: the site's production Worker, from
 *  its config (site.meta.ts, D71). A deploy points elsewhere with the Pages
 *  environment variable CSV_API_URL. */
const DEFAULT_API = SITE_META.workers.production;

/** A preview is a nicety — never hold the shell up for one. */
const META_TIMEOUT_MS = 1500;

/** Only the title is read — a preview says which board this is, nothing that
 *  goes stale between publishes. */
interface BoardMeta {
  title?: string;
}

async function fetchBoardMeta(api: string, slug: string): Promise<BoardMeta | null> {
  try {
    const res = await fetch(`${api.replace(/\/$/, '')}/leaderboards/${encodeURIComponent(slug)}/meta`, {
      headers: { accept: 'application/json' },
      signal: AbortSignal.timeout(META_TIMEOUT_MS),
    });
    if (!res.ok) return null;
    const meta = (await res.json()) as BoardMeta;
    return meta && typeof meta.title === 'string' && meta.title.trim() ? meta : null;
  } catch {
    return null;
  }
}

export async function onRequest(context: PagesContext): Promise<Response> {
  const res = await context.next();
  if (context.request.method !== 'GET') return res;
  if (!(res.headers.get('content-type') ?? '').includes('text/html')) return res;

  const url = new URL(context.request.url);
  const path = parseBoardPath(url.pathname);
  if (!path) return res;

  const meta = await fetchBoardMeta(context.env.CSV_API_URL ?? DEFAULT_API, path.slug);
  if (!meta) return res;

  const title = boardPageTitle(meta.title, path.tab);
  const description = boardPageDescription(meta.title, path.tab);
  const canonical = `${url.origin}${url.pathname}`;

  // The shell's validators describe the untransformed index.html, so a
  // conditional request could hand a browser back its cached generic copy.
  // Drop them: the shell is already sent `max-age=0, must-revalidate`.
  const out = new Response(res.body, res);
  out.headers.delete('etag');
  out.headers.delete('last-modified');
  // Makes "is the preview live?" a one-line curl.
  out.headers.set('x-tpg-board-preview', path.slug);

  const content = (value: string) => ({
    element(el: RewriterElement) {
      el.setAttribute('content', value);
    },
  });

  return new HTMLRewriter()
    .on('title', {
      element(el) {
        el.setInnerContent(title);
      },
    })
    .on('meta[name="description"]', content(description))
    .on('meta[property="og:title"]', content(title))
    .on('meta[property="og:description"]', content(description))
    .on('meta[property="og:url"]', content(canonical))
    .on('meta[name="twitter:title"]', content(title))
    .on('meta[name="twitter:description"]', content(description))
    .on('link[rel="canonical"]', {
      element(el) {
        el.setAttribute('href', canonical);
      },
    })
    .transform(out);
}
