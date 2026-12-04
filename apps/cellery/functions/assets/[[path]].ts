// A build asset that isn't here is missing, not a page.
//
// Every real route is rewritten to the app shell (_redirects: /* → /index.html
// 200), and that rule cannot tell a client route from a dead asset. So a shell
// that outlived its deploy — held by a service worker, or by the browser's own
// cache — asks for /assets/index-OLD.css and gets index.html back with status
// 200. Two things then go wrong at once: the browser refuses it ("Refused to
// apply style… MIME type") and renders unstyled or fails to boot, and the
// /assets/* rule in _headers stamps that HTML `immutable, max-age=31536000`, so
// the browser keeps the wrong answer at that URL for a year. Refreshing cannot
// clear it; only a private window looks healthy.
//
// _redirects can't express this: a 404 status on the /assets/* rule is ignored,
// and adding a 404.html to force it makes Pages treat that file as the site's
// not-found page, which 404s every deep link in the app. Both were tried. So the
// check lives here instead — pass real assets straight through, and turn the
// SPA rewrite's lie into an honest 404 that is explicitly not cacheable.

interface PagesContext {
  next(): Promise<Response>;
}

export async function onRequest(context: PagesContext): Promise<Response> {
  const res = await context.next();

  // A real asset is JS, CSS, WASM, a font, an image — never a document. If the
  // rewrite answered, it is HTML, and no asset under /assets/ is ever HTML.
  const isRewrite = res.ok && (res.headers.get('content-type') ?? '').includes('text/html');
  if (!isRewrite) return res;

  return new Response('Not found', {
    status: 404,
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      // Never let a miss be remembered: the asset may exist on the next deploy,
      // and a cached 404 would be its own kind of poison.
      'Cache-Control': 'no-store',
    },
  });
}
