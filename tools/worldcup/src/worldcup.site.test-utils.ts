// The test sites the World Cup's tests install (one per test file: a page installs one site, once).
// The page asks the shell's link() for its two links into the tracker and the site for its name, so
// it runs on an installed site: Cellery's name, this package's two tools (src/tool.ts) and a tracker
// tool with the route and name of tools/tracker's manifest, or the same site without the tracker.
import { installSite, type SiteConfig, type ToolManifest } from '@tpg-kit/shell';
import { vi } from 'vitest';
import tools from './tool';

const page = () => Promise.resolve({ default: () => null });

/** The tracker's settings page, as tools/tracker's manifest names it (`tracker:settings`). */
export const TRACKER: ToolManifest = {
  id: 'tracker',
  title: 'tracker',
  description: 'The tracker tool.',
  status: 'stable',
  routes: [{ path: '/tracker/settings', component: page, name: 'settings' }],
};

/** Install Cellery's name with the World Cup's tools, and these (the Worker backend, unreachable: the tests mock what the page reads). */
export function installTestSite(extra: ToolManifest[]): void {
  vi.stubGlobal(
    'fetch',
    vi.fn(() => Promise.resolve(new Response('', { status: 503 }))),
  );
  const site: SiteConfig = {
    name: "Cellery's TPG Tools",
    description: 'For the World Cup tests.',
    home: '/closest/worldcup',
    nav: [],
    tools: [...tools, ...extra],
    backend: { kind: 'worker', url: 'https://api.example.invalid', discordClientId: 'test-client-id' },
  };
  installSite(site);
}
