// Link previews for /closest/tournament.
//
// The tournament page is a client-rendered SPA route, and a crawler (Discord,
// Slack, iMessage, X) never runs our JS — so a shared bracket link unfurled as
// the same generic "Cellery's TPG Tools" card as every other page. This
// Cloudflare Pages Function sits in front of the route and rewrites the <title>
// and the OG/Twitter tags in the HTML shell on the way out. Nothing else
// changes: the same index.html, the same headers, the same SPA boots and takes
// over.
//
// The season is in the query (?t=<challonge-slug>), so an S2 link unfurls as S2
// and a bare link as whichever season is current.
//
// Failure is always "leave the shell alone" — an unknown slug just falls back
// to the current tournament. This can improve a preview, never break a load.
//
// The copy comes from @tpg-kit/bracket (its page-meta.ts), shared with the page's own
// document.title so the two never drift.

import { tournamentBySlug, tournamentPageDescription, tournamentPageTitle, tournamentPageUrl } from '@tpg-kit/bracket';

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
  next(): Promise<Response>;
}

export async function onRequest(context: PagesContext): Promise<Response> {
  const res = await context.next();
  if (context.request.method !== 'GET') return res;
  if (!(res.headers.get('content-type') ?? '').includes('text/html')) return res;

  const url = new URL(context.request.url);
  const ref = tournamentBySlug(url.searchParams.get('t'));
  const title = tournamentPageTitle(ref.slug);
  const description = tournamentPageDescription(ref.slug);
  const canonical = tournamentPageUrl(url.origin, ref.slug);

  // The shell's validators describe the untransformed index.html, so a
  // conditional request could hand a browser back its cached generic copy.
  // Drop them: the shell is already sent `max-age=0, must-revalidate`.
  const out = new Response(res.body, res);
  out.headers.delete('etag');
  out.headers.delete('last-modified');
  // Makes "is the preview live?" a one-line curl.
  out.headers.set('x-tpg-tournament-preview', ref.slug);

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
