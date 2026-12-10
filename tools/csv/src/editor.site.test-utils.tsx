// The site the editor runs on in its tests: Cellery's name, the csv tool and the tracker's Settings
// (the player link's "Import it on Tracker → Settings"), on the Worker backend, where the site's fetch
// (siteFetch()) is the global one. The global
// fetch is the case's (editor.world.test-utils.ts stubs it per case); before a case it answers 503.
import { installSite, type SiteConfig, type ToolManifest } from '@tpg-kit/shell';
import type { JSX } from '@solidjs/web';
import { vi } from 'vitest';
import tool from './tool';

const page = () => Promise.resolve({ default: () => null });

/** The tracker's Settings page, as tools/tracker's manifest names it (`tracker:settings`). */
export const TRACKER: ToolManifest = {
  id: 'tracker',
  title: 'Tracker',
  description: 'The tracker.',
  status: 'stable',
  routes: [{ path: '/tracker/settings', component: page, name: 'settings' }],
};

/** Install Cellery's name with the csv tool and these, on `backend` (the Worker unless given), with `more` of the site's config (its contact). */
export function installTestSite(
  extra: ToolManifest[],
  backend: SiteConfig['backend'] = { kind: 'worker', url: 'https://api.example.invalid', discordClientId: 'test-client-id' },
  more: Partial<SiteConfig> = {},
): void {
  vi.stubGlobal(
    'fetch',
    vi.fn(() => Promise.resolve(new Response('', { status: 503 }))),
  );
  installSite({
    name: "Cellery's TPG Tools",
    description: 'For the CSV editor tests.',
    home: '/csv/editor',
    nav: [{ id: 'csv', label: 'CSV', color: 'accent-green', icon: 'M0 0', defaultPath: '/csv/editor' }],
    tools: [tool, ...extra],
    backend,
    ...more,
  });
}

/** The Frame: nothing around the page (the pickers and the map are the probes, which read no services). */
export const portFrame = (props: { children: JSX.Element }): JSX.Element => props.children;
