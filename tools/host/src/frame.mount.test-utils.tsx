// Mounting the host's frame for its cases (frame.cases.test-utils.ts). Each tab is
// a fresh module registry (vi.resetModules), Solid and the router included, so this module is imported
// in the tab's own registry (the tab's `load`) and its JSX, render() and MemoryRouter are the same
// copies the pages use. The cases module itself touches only the DOM.
//
// The view is the app's: the sign-in gate around the page (the shell's guarded()), and beside it, when
// asked, the context menu, as the nav shows it in the host section; inside the test's Frame (the site's
// services, frame.services.test-utils.tsx). The case's sign-in becomes
// a signal of this registry's Solid (caseSite().user, read by the stand-ins), so a sign-in or sign-out
// re-renders what reads it.
import { createMemoryHistory, MemoryRouter } from '@solidjs/router';
import { createSignal, type JSX } from 'solid-js';
import { render } from 'solid-js/web';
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
  /** Sign in as this user, or out (null). */
  signIn(user: CaseUser | null): void;
  dispose(): void;
}

export function mount(parts: FrameParts, url: string, opts: { menu?: boolean; signedOut?: boolean } = {}): Mounted {
  const site = caseSite();
  const [user, setUser] = createSignal<CaseUser | null>(opts.signedOut ? null : site.user);
  Object.defineProperty(site, 'user', { configurable: true, enumerable: true, get: user });
  const history = createMemoryHistory();
  history.set({ value: url, replace: true, scroll: false });
  const root = document.createElement('div');
  root.id = 'root';
  document.body.append(root);
  const { Host, HostContextMenu, RequireAuth, Frame } = parts;
  const dispose = render(
    () => (
      <MemoryRouter
        history={history}
        root={() => (
          <Frame>
            {opts.menu ? <HostContextMenu /> : null}
            <RequireAuth>
              <Host />
            </RequireAuth>
          </Frame>
        )}
      />
    ),
    root,
  );
  return {
    where: () => history.get(),
    go: (to) => history.set({ value: to, scroll: false }),
    signIn: (u) => setUser(u),
    dispose: () => {
      dispose();
      root.remove();
    },
  };
}
