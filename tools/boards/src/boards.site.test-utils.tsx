// The site the board runs on in its tests, and what wraps the page.
import { installSite, link, type SiteConfig, type ToolManifest } from '@tpg-kit/shell';
import { type Services, ServicesProvider } from '@tpg-kit/widgets';
import { createMockServices } from '@tpg-kit/widgets/mock';
import type { JSX } from '@solidjs/web';
import { vi } from 'vitest';
import tool from './tool';

const page = () => Promise.resolve({ default: () => null });

/** The Fair Draw verifier, as tools/verify's manifest names it (`verify:verify`): the board's links to a draw. */
export const VERIFY: ToolManifest = {
  id: 'verify',
  title: 'Verify',
  description: 'The Fair Draw verifier.',
  status: 'unlisted',
  routes: [{ path: '/verify', component: page, standalone: true, name: 'verify' }],
};

/**
 * Install Cellery's name (or `options.name`) with the board and these (the verifier, or none): the Worker backend,
 * unreachable (the tests mock what the page reads), a dev build unless a test says otherwise (the
 * demo boards), and the data folder at this origin's /data/, where the case's fetch serves the
 * coastline's index.
 */
export function installTestSite(extra: ToolManifest[], options: { dev?: boolean; name?: string } = {}): void {
  vi.stubGlobal(
    'fetch',
    vi.fn(() => Promise.resolve(new Response('', { status: 503 }))),
  );
  const site: SiteConfig = {
    name: options.name ?? "Cellery's TPG Tools",
    description: 'For the board’s tests.',
    home: '/leaderboard/open-cup',
    nav: [],
    tools: [tool, ...extra],
    backend: { kind: 'worker', url: 'https://api.example.invalid', discordClientId: 'test-client-id' },
    dev: options.dev ?? true,
    platform: { dataUrl: `${location.origin}/data/` },
  };
  installSite(site);
}

/**
 * The Frame: the site's services, as the shell's frame provides them, with what the board's
 * widgets read of them: the shell's link() and the browser's storage.
 */
export function portFrame(): (props: { children: JSX.Element }) => JSX.Element {
  const { services } = createMockServices();
  const theirs: Services = {
    ...services,
    link,
    storage: {
      getItem: (k) => localStorage.getItem(k),
      setItem: (k, v) => localStorage.setItem(k, v),
      removeItem: (k) => localStorage.removeItem(k),
    },
  };
  return (props) => <ServicesProvider services={theirs}>{props.children}</ServicesProvider>;
}
