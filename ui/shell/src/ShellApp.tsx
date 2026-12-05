import { A, Navigate, type RouteDefinition, type RouteSectionProps, Router, useCurrentMatches, useLocation } from '@solidjs/router';
import { MapSettingsProvider } from '@tpg-kit/map';
import { ServicesProvider } from '@tpg-kit/widgets';
import type { JSX } from '@solidjs/web';
import { type Component, lazy, onMount, Show } from 'solid-js';
import { AuthCallback } from './frame/AuthCallback';
import { Nav } from './frame/Nav';
import { RequireAuth } from './frame/RequireAuth';
import { ShortRedirect } from './frame/ShortRedirect';
import { redirectHref } from './redirect';
import { createMapSettings, createServices } from './services';
import { installSite } from './site';
import { startPage } from './start-stores';
import type { SiteConfig } from './types';

export interface ShellAppProps {
  site: SiteConfig;
}

/**
 * The app frame: the site's nav, every tool's routes (each page loads lazily; one that requires a
 * sign-in inside RequireAuth), the shell's own two (`/auth/callback`, `/s/:code`), the tools'
 * redirects, `/` → `site.home`, and a not-found page. Redirects keep the query string and the hash.
 * The site is installed here, first (installSite: the registry, the flags, the platform, the
 * sign-in, the stores, the tools' start()), so a conflicting manifest stops the app at startup with
 * the RegistryError's message.
 *
 * Around the routes, under the one root: the widgets' Services and the map's MapSettings (D45, D46),
 * built once from the stores, so every page has both. The layout: a standalone page (the route's
 * `standalone`, the short links') gets no nav and takes the status-bar inset itself; once the frame
 * is on screen, on a page that isn't standalone, it loads the tracker dataset and the rest of the
 * page start-up (start-stores.ts, startPage).
 */
export function ShellApp(props: ShellAppProps): JSX.Element {
  // The site config is static: read once, not tracked.
  const site = props.site;
  const registry = installSite(site);
  const services = createServices();
  const mapSettings = createMapSettings();

  const routes: RouteDefinition[] = [
    { path: '/', component: () => <Redirect to={site.home} /> },
    ...registry.routes.map((r) => ({
      path: r.path,
      component: r.requiresAuth ? guarded(lazy(r.component)) : lazy(r.component),
      info: { standalone: r.standalone },
    })),
    { path: '/auth/callback', component: AuthCallback },
    { path: '/s/:code', component: ShortRedirect, info: { standalone: true } },
    ...registry.redirects.map((r) => ({ path: r.from, component: () => <Redirect to={r.to} /> })),
    { path: '*404', component: NotFound },
  ];

  const Frame = (frame: RouteSectionProps) => {
    const matches = useCurrentMatches();
    // The public board, /verify and the short links are standalone, full-bleed surfaces: no app nav.
    const standalone = () => matches().some((m) => m.route.info?.standalone === true);
    // The layout's onMount: skipped on the standalone pages.
    onMount(() => {
      if (!standalone()) startPage();
    });
    return (
      // Standalone surfaces have no Nav to carry the iOS status-bar inset
      // (pt-safe), so the layout root takes it — otherwise their headers sit
      // under the notch when the installed app opens them. No-op in browsers.
      <div class={`h-full flex flex-col ${standalone() ? 'pt-safe' : ''}`}>
        <Show when={!standalone()}>
          <Nav />
        </Show>
        <main class="flex-1 overflow-hidden">{frame.children}</main>
      </div>
    );
  };

  return (
    <ServicesProvider services={services}>
      <MapSettingsProvider settings={mapSettings}>
        <Router root={Frame}>{routes}</Router>
      </MapSettingsProvider>
    </ServicesProvider>
  );
}

/** A page for signed-in users only: the sign-in gate until then. */
function guarded(Page: Component): Component {
  return () => (
    <RequireAuth>
      <Page />
    </RequireAuth>
  );
}

function Redirect(props: { to: string }) {
  const location = useLocation();
  return <Navigate href={redirectHref(props.to, location)} />;
}

function NotFound() {
  const location = useLocation();
  return (
    <section>
      <h1>Not found</h1>
      <p>I can't find anything at {location.pathname}.</p>
      <A href="/">Back to the start</A>
    </section>
  );
}
