// /s/:code — client-side fallback resolver for short links.
//
// In production the site's /s/* Worker route 302s before the SPA ever
// loads, so this page normally never renders. It's the safety net for when
// the Worker route isn't configured → Pages serves the SPA, and we bounce
// the browser to the Worker's own /s/:code, which 302s for us
// (a top-level navigation, so no CORS).
//
// The shell's own standalone route at exactly /s/:code (D47). Where the browser goes is the site's
// client's (`shortLinks.redirectUrl`). On a mock site the mock backend's fake Worker holds the short
// links, and no navigation reaches it (its host doesn't exist), so the page asks it: its 302 is
// where the browser goes, and anything else is a link that doesn't exist.

import { createSignal, onSettled, Show } from 'solid-js';
import { useParams } from '@solidjs/router';
import { siteApi, siteMockBackend } from '../api/site-api';

export function ShortRedirect() {
  const params = useParams();
  const [failed, setFailed] = createSignal(false);

  onSettled(() => {
    const code = params.code;
    if (!code) {
      setFailed(true);
      return;
    }

    const api = siteApi();
    const mock = api.kind === 'mock' ? siteMockBackend() : null;
    if (mock) {
      mock
        .then((backend) => backend?.control.fetch(api.shortLinks.redirectUrl(code), { redirect: 'manual' }))
        .then((res) => {
          const to = res && res.status >= 300 && res.status < 400 ? res.headers.get('Location') : null;
          if (to) window.location.replace(to);
          else setFailed(true);
        })
        .catch(() => setFailed(true));
      return;
    }

    // Let the Worker do the 302 via a top-level navigation (no CORS).
    window.location.replace(api.shortLinks.redirectUrl(code));
  });

  return (
    <div class="h-full flex items-center justify-center text-text-muted text-sm">
      <Show when={failed()} fallback={<span>Redirecting…</span>}>
        <span>This short link doesn’t exist or has expired.</span>
      </Show>
    </div>
  );
}
