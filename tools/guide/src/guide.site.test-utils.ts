// The test sites the Guide's tests install (one per test file: a page installs one site, once). The
// page asks the shell's link() for its links and the site for its name, so it runs on an installed
// site: here one whose proximity and csv tools have the routes and names of their manifests
// (tools/proximity's and tools/csv's src/tool.ts), named as Cellery is, or one without those two.
import { installSite, type SiteConfig, type ToolManifest } from '@tpg-kit/shell';
import { vi } from 'vitest';

const page = () => Promise.resolve({ default: () => null });
const tool = (id: string, routes: [path: string, name: string][]): ToolManifest => ({
  id,
  title: id,
  description: `The ${id} tool.`,
  status: 'stable',
  routes: routes.map(([path, name]) => ({ path, component: page, name })),
});

/** The routes and names the Guide links to, as tools/proximity's and tools/csv's manifests declare them. */
export const PROXIMITY = tool('proximity', [
  ['/analysis/proximity', 'analysis'],
  ['/closest/single', 'closest-single'],
  ['/closest/multi', 'closest-multi'],
  ['/closest/group', 'closest-group'],
  ['/midpoint/single', 'midpoint-single'],
  ['/midpoint/multi', 'midpoint-multi'],
  ['/midpoint/cities', 'midpoint-cities'],
]);
export const CSV = tool('csv', [
  ['/csv/editor', 'editor'],
  ['/csv/mine', 'mine'],
]);
export const GUIDE = tool('guide', [['/guide', 'guide']]);

/** Install a site with these tools (the Worker backend, unreachable: nothing here reads it), named as Cellery is unless `name` says. */
export function installTestSite(tools: ToolManifest[], name = "Cellery's TPG Tools"): void {
  vi.stubGlobal(
    'fetch',
    vi.fn(() => Promise.resolve(new Response('', { status: 503 }))),
  );
  const site: SiteConfig = {
    name,
    description: 'For the Guide tests.',
    home: '/guide',
    nav: [],
    tools,
    backend: { kind: 'worker', url: 'https://api.example.invalid', discordClientId: 'test-client-id' },
  };
  installSite(site);
}
