// The site the Games pages run on in their tests, and what wraps each page.
import { installSite, link, type SiteConfig, type ToolManifest } from '@tpg-kit/shell';
import { MapSettingsProvider } from '@tpg-kit/map';
import { createMockMapSettings } from '@tpg-kit/map/mock';
import { type Services, ServicesProvider } from '@tpg-kit/widgets';
import { createMockServices } from '@tpg-kit/widgets/mock';
import type { JSX } from '@solidjs/web';
import { vi } from 'vitest';
import tool from './tool';

const page = () => Promise.resolve({ default: () => null });

/** The public board, as tools/boards' manifest names it (`boards:board`): the overview's and /admin's links. */
export const BOARDS: ToolManifest = {
  id: 'boards',
  title: 'Leaderboard',
  description: 'The public board.',
  status: 'unlisted',
  routes: [{ path: '/leaderboard/:slug/:tab?/:sub?', component: page, standalone: true, name: 'board' }],
};

/** Install Cellery's name with the Games tool and these (the Worker backend, unreachable: the tests mock what the pages read). */
export function installTestSite(extra: ToolManifest[]): void {
  vi.stubGlobal(
    'fetch',
    vi.fn(() => Promise.resolve(new Response('', { status: 503 }))),
  );
  const site: SiteConfig = {
    name: "Cellery's TPG Tools",
    description: 'For the Games tests.',
    home: '/games',
    nav: [{ id: 'games', label: 'Games', color: 'accent-yellow', icon: 'M0 0', defaultPath: '/games' }],
    tools: [tool, ...extra],
    backend: { kind: 'worker', url: 'https://api.example.invalid', discordClientId: 'test-client-id' },
  };
  installSite(site);
}

/**
 * The Frame: the site's services, as the shell's frame provides them, with what the Games widgets
 * read of them: the shell's link() (GameCard's game, the tables' players) and the browser's storage
 * (the player page's folds, which Collapsible keeps there). And the map's settings, in km: GamesMap
 * writes a submission's distance with them.
 */
export function portFrame(): (props: { children: JSX.Element }) => JSX.Element {
  const { services } = createMockServices();
  const { settings } = createMockMapSettings();
  const theirs: Services = {
    ...services,
    link,
    storage: {
      getItem: (k) => localStorage.getItem(k),
      setItem: (k, v) => localStorage.setItem(k, v),
      removeItem: (k) => localStorage.removeItem(k),
    },
  };
  return (props) => (
    <ServicesProvider services={theirs}>
      <MapSettingsProvider settings={settings}>{props.children}</MapSettingsProvider>
    </ServicesProvider>
  );
}
