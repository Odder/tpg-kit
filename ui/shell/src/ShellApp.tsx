import { createRouter, type RouteDefinition, type RouteSectionProps, useLocation, useNavigate, useRouteMatches } from '@solidjs/router';
import { MapSettingsProvider } from '@tpg-kit/map';
import { ServicesProvider } from '@tpg-kit/widgets';
import type { JSX } from '@solidjs/web';
import { type Component, createEffect, createMemo, createSignal, Errored, lazy, Loading, onSettled, runWithOwner, Show, untrack } from 'solid-js';
import { AuthCallback } from './frame/AuthCallback';
import { Nav, type SettingsAsk } from './frame/Nav';
import { FrameError, PageError } from './frame/PageError';
import { RequireAuth } from './frame/RequireAuth';
import { ShortRedirect } from './frame/ShortRedirect';
import { StorageNotice } from './frame/StorageNotice';
import { redirectHref } from './redirect';
import { createMapSettings, createServices } from './services';
import { installSite } from './site';
import { startPage } from './start-stores';
import { dismissStorageNotice, storageNoticeShown } from './storage-notice';
import type { SiteConfig } from './types';

export interface ShellAppProps {
  site: SiteConfig;
}

/**
 * The app frame: the site's nav, every tool's routes (each page loads lazily; one that requires a
 * sign-in inside RequireAuth), the shell's own two (`/auth/callback`, `/s/:code`), the tools'
 * redirects, `/` → `site.home`, and a not-found page. Redirects keep the query string and the hash,
 * and replace the history entry.
 * The site is installed here, first (installSite: the registry, the flags, the platform, the
 * sign-in, the stores, the tools' start()), so a conflicting manifest stops the app at startup with
 * the RegistryError's message.
 *
 * The router (@solidjs/router 2) is made here, once, from the site's routes: createRouter only
 * compiles the route table, and the session (the location, the history, the link state) starts where
 * its instance is rendered, below. A page has one ShellApp, so one router.
 *
 * Around the routes, under the one root: the widgets' Services and the map's MapSettings (D45, D46),
 * built once from the stores, so every page has both. The layout: a standalone page (the route's
 * `standalone`, the short links') gets no nav and takes the status-bar inset itself; once the frame
 * is on screen, on a page that isn't standalone, it loads the tracker dataset and the rest of the
 * page start-up (start-stores.ts, startPage). Under the nav, on those pages, the storage notice
 * (frame/StorageNotice.tsx).
 *
 * A page's code loads when its route is first shown, under the frame's <Loading>: the nav stays, and
 * the page's area is empty until the chunk arrives, on the first page and on every later one.
 *
 * Around that, the frame's <Errored>: the last line of defence for a page that throws (as it renders,
 * in a later update, in an effect, from a request, or as its code fails to load) with nothing of its
 * own to catch it. Solid stops every update on the page for good after an error nobody caught; here
 * the page's area shows the notice instead (frame/PageError.tsx) and the nav goes on working. A
 * standalone page has it too. A tool still catches what it can explain better.
 *
 * Around everything, the last boundary. The nav, the user menu, the storage notice and the Settings
 * modal sit outside the page's area, so the page's <Errored> can't catch what they throw. What a tool
 * hands the nav has a boundary of its own (frame/ToolSlot.tsx); for the rest (a stored session of a
 * shape the nav can't read is one way), the whole frame gives way to one notice with "Reload"
 * (PageError.tsx's FrameError), where the page would otherwise be blank or frozen with nothing said.
 */
export function ShellApp(props: ShellAppProps): JSX.Element {
  // The site config is static: read once, and never followed.
  const site = untrack(() => props.site);
  // The install is the page's, not this component's: it gives the stores their first values, which
  // a component's body may not write, and what it starts lives as long as the page. So no owner.
  const registry = runWithOwner(null, () => installSite(site));
  const services = createServices();
  const mapSettings = createMapSettings();

  const routes: RouteDefinition[] = [
    { path: '/', component: redirectTo(site.home) },
    ...registry.routes.map((r) => ({
      path: r.path,
      component: r.requiresAuth ? guarded(lazy(r.component)) : lazy(r.component),
      info: { standalone: r.standalone },
    })),
    { path: '/auth/callback', component: AuthCallback },
    { path: '/s/:code', component: ShortRedirect, info: { standalone: true } },
    ...registry.redirects.map((r) => ({ path: r.from, component: redirectTo(r.to) })),
    { path: '*404', component: NotFound },
  ];
  const Router = createRouter({ routes });

  const Frame = (frame: RouteSectionProps) => {
    const location = useLocation();
    const matches = useRouteMatches();
    // The public board, /verify and the short links are standalone, full-bleed surfaces: no app nav.
    const standalone = createMemo(() => matches().some((m) => m.route.info?.standalone === true));
    // "Check storage" asks the nav for the Settings modal on its Storage tab. An ask is an event, not
    // a value the nav may find again later: it is counted, and the nav takes each count once.
    const [settingsAsk, setSettingsAsk] = createSignal<SettingsAsk | null>(null);
    // Once the layout is on screen: skipped on the standalone pages.
    onSettled(() => {
      if (!standalone()) startPage();
    });
    return (
      // Standalone surfaces have no Nav to carry the iOS status-bar inset
      // (pt-safe), so the layout root takes it — otherwise their headers sit
      // under the notch when the installed app opens them. No-op in browsers.
      <div class={`h-full flex flex-col ${standalone() ? 'pt-safe' : ''}`}>
        <Show when={!standalone()}>
          <Nav settingsAsk={settingsAsk()} />
          <Show when={storageNoticeShown()}>
            <StorageNotice onCheck={() => setSettingsAsk((last) => ({ tab: 'storage', asks: (last?.asks ?? 0) + 1 }))} onDismiss={dismissStorageNotice} />
          </Show>
        </Show>
        <main class="flex-1 overflow-hidden">
          {/* Over the <Loading>, as everywhere here: whatever the page throws, its code failing to
              load included, ends in the notice and not in a page that has stopped for good. */}
          <Errored fallback={(error, reset) => <PageFailed error={error} reset={reset} />}>
            {/* A page whose code is still loading leaves this area empty, as it always has, and holds
                nothing else. `on`: a new path shows the empty area at once, where the page before would
                be the wrong one to keep under a nav that has moved on. */}
            <Loading on={location.pathname}>{frame.children}</Loading>
          </Errored>
        </main>
      </div>
    );
  };

  return (
    <Errored fallback={(error) => <FrameFailed error={error} />}>
      <ServicesProvider services={services}>
        <MapSettingsProvider settings={mapSettings}>
          <Router>{Frame}</Router>
        </MapSettingsProvider>
      </ServicesProvider>
    </Errored>
  );
}

/**
 * The whole frame once something outside the page's area has thrown and nothing caught it: the notice,
 * alone, with the status-bar inset the nav would have carried. The error goes to the console, each one
 * once. There is no "Try again": the nav, the router and the page would all be made anew over the state
 * that threw, which is what a reload does properly.
 */
function FrameFailed(props: { error: () => unknown }) {
  createEffect(
    () => props.error(),
    (error) => console.error('[shell] The frame threw, and nothing caught it:', error),
  );
  return (
    <div class="h-full pt-safe">
      <FrameError error={props.error()} onReload={() => window.location.reload()} />
    </div>
  );
}

/**
 * The page's area once the page has thrown: the notice, with the frame's part of it.
 * - The error goes to the console, each one once: the notice shows its message only.
 * - "Try again" is the boundary's reset: what failed runs once more.
 * - Another address is another try. Going to another route clears the boundary by itself (its content
 *   is another page); the same route at another address (/games/1 to /games/2, another query) keeps
 *   the page, and with it an error nothing there reads the address for, so the reset is asked for.
 */
function PageFailed(props: { error: () => unknown; reset: () => void }) {
  const location = useLocation();
  createEffect(
    () => props.error(),
    (error) => console.error('[shell] The page threw, and nothing of its own caught it:', error),
  );
  createEffect(
    () => `${location.pathname}${location.search}`,
    () => props.reset(),
    { defer: true },
  );
  return <PageError error={props.error()} onRetry={() => props.reset()} onReload={() => window.location.reload()} />;
}

/**
 * A page for signed-in users only: the sign-in gate until then.
 *
 * The page has a <Loading> of its own under the gate. Its code starts loading at the sign-in, and
 * Solid holds a change for what it makes pending unless that sits under a boundary that is new with
 * it: under the frame's alone, a sign-in on the page (the mock's; a session that comes back) would
 * itself wait for the code, the gate staying and the nav not yet showing who signed in. With this
 * one the gate goes at once and the page's area is empty meanwhile, as on any first visit.
 */
function guarded(Page: Component): Component {
  return () => (
    <RequireAuth>
      <Loading>
        <Page />
      </Loading>
    </RequireAuth>
  );
}

/**
 * A route that only sends its visitor on to `to`, with the query string and the hash they came
 * with, in place of the history entry. It navigates in its setup and renders nothing, so no page
 * shows on the way.
 */
function redirectTo(to: string): Component {
  return () => {
    const location = useLocation();
    const navigate = useNavigate();
    // Read once, never followed: the redirect leaves from where the visitor is as it's set up.
    navigate(
      untrack(() => redirectHref(to, location)),
      { replace: true },
    );
    return null;
  };
}

function NotFound() {
  const location = useLocation();
  return (
    <section>
      <h1>Not found</h1>
      <p>I can't find anything at {location.pathname}.</p>
      <a href="/">Back to the start</a>
    </section>
  );
}
