// The site the tracker's pages run on in their tests, and what wraps each page.
import { MapSettingsProvider } from '@tpg-kit/map';
import { createMockMapSettings } from '@tpg-kit/map/mock';
import { installSite, type SiteConfig, type ToolManifest } from '@tpg-kit/shell';
import { type Services, ServicesProvider } from '@tpg-kit/widgets';
import { createMockServices } from '@tpg-kit/widgets/mock';
import type { JSX } from '@solidjs/web';
import { vi } from 'vitest';
import tool from './tool';
import * as w from './tracker.world.test-utils';

const page = () => Promise.resolve({ default: () => null });

/** Proximity's page, as tools/proximity's manifest names it (`proximity:analysis`): the Explorer's hand-offs. */
export const PROXIMITY: ToolManifest = {
  id: 'proximity',
  title: 'proximity',
  description: 'The Proximity tool.',
  status: 'stable',
  routes: [{ path: '/analysis/proximity', component: page, name: 'analysis' }],
};

/** Install Cellery's name with the tracker's tool and these (the Worker backend, unreachable: the tests mock what the pages read). */
export function installTestSite(extra: ToolManifest[]): void {
  vi.stubGlobal(
    'fetch',
    vi.fn(() => Promise.resolve(new Response('', { status: 503 }))),
  );
  const site: SiteConfig = {
    name: "Cellery's TPG Tools",
    description: 'For the tracker tests.',
    home: '/tracker/settings',
    nav: [{ id: 'tracker', label: 'Tracker', color: 'accent-purple', icon: 'M0 0', defaultPath: '/tracker/settings' }],
    tools: [tool, ...extra],
    backend: { kind: 'worker', url: 'https://api.example.invalid', discordClientId: 'test-client-id' },
  };
  installSite(site);
}

/**
 * The Frame: the site's services, as the shell's frame provides them, with what the pages
 * read of them from the world (TrackerPausedNotice: the sign-in, the paused refresh and the
 * dataset's age; the backend is the Worker), and the map's settings (the mock's, which no page here
 * reads: the Explorer's layer menu has no distance setting).
 */
export function portFrame(): (props: { children: JSX.Element }) => JSX.Element {
  const { services } = createMockServices();
  const theirs: Services = {
    ...services,
    api: { ...services.api, kind: 'worker' } as Services['api'],
    auth: { ...services.auth, login: w.login },
    sources: { ...services.sources, trackerUpdatesPaused: w.trackerUpdatesPaused, trackerAgeLabel: w.trackerAgeLabel },
  };
  const { settings } = createMockMapSettings();
  return (props) => (
    <ServicesProvider services={theirs}>
      <MapSettingsProvider settings={settings}>{props.children}</MapSettingsProvider>
    </ServicesProvider>
  );
}
