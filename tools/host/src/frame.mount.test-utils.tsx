// Mounting the host's frame for its cases (frame.cases.test-utils.ts). Each tab is
// a fresh module registry (vi.resetModules), Solid and the router included, so this module is imported
// in the tab's own registry (the tab's `load`) and its JSX, render() and router are the same
// copies the pages use. The cases module itself touches only the DOM.
//
// The view is the app's: the sign-in gate around the page (the shell's guarded()), and beside it, when
// asked, the context menu, as the nav shows it in the host section; inside the test's Frame (the site's
// services, frame.services.test-utils.tsx). The case's sign-in becomes
// a signal of this registry's Solid (caseSite().user, read by the stand-ins), so a sign-in or sign-out
// re-renders what reads it.
import { createRouter, memoryHistory } from '@solidjs/router';
import { type JSX, render } from '@solidjs/web';
import { createSignal, flush } from 'solid-js';
import { type CaseUser, caseSite } from './site-cases.test-utils';

// biome-ignore lint/suspicious/noExplicitAny: the pages' components are taken as they are
type Component = (props: any) => JSX.Element;

/** What a tab mounts: the page, the context menu, the gate and the frame. */
export interface FrameParts {
  Host: Component;
  HostContextMenu: Component;
  RequireAuth: Component;
  Frame: Component;
}

export interface Mounted {
  /** Where the router is (path and query). */
  where(): string;
  /** Go somewhere, as a link would. */
  go(url: string): void;
  /** This tab's Solid, flushed: what a browser does between two events (the cases fire theirs in one go). */
  flush(): void;
  /** Sign in as this user, or out (null). */
  signIn(user: CaseUser | null): void;
  dispose(): void;
}

export function mount(parts: FrameParts, url: string, opts: { menu?: boolean; signedOut?: boolean } = {}): Mounted {
  const site = caseSite();
  const [user, setUser] = createSignal<CaseUser | null>(opts.signedOut ? null : site.user);
  Object.defineProperty(site, 'user', { configurable: true, enumerable: true, get: user });
  // One router for the mount, on a memory history that starts at `url`. The page is the router's
  // layout, as the app's frame is; the one route under it matches everything and renders nothing.
  const history = memoryHistory(url);
  const Router = createRouter({ routes: [{ path: '*all', component: () => null }], history });
  const root = document.createElement('div');
  root.id = 'root';
  document.body.append(root);
  const { Host, HostContextMenu, RequireAuth, Frame } = parts;
  const dispose = render(
    () => (
      <Router>
        {() => (
          <Frame>
            {opts.menu ? <HostContextMenu /> : null}
            <RequireAuth>
              <Host />
            </RequireAuth>
          </Frame>
        )}
      </Router>
    ),
    root,
  );
  // What mounted shows before this returns, as it did when a render was synchronous.
  flush();
  return {
    where: () => history.get(),
    flush,
    go: (to) => {
      history.set({ value: to, scroll: false });
      flush();
    },
    signIn: (u) => {
      setUser(u);
      flush();
    },
    dispose: () => {
      dispose();
      flush();
      root.remove();
    },
  };
}
