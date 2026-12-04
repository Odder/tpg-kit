// createServices().link (D45's amendment): the shell's link() itself, which the widgets' nine
// internal links ask for their paths. On a site whose manifests declare the five route names the
// widgets ask for, each resolves to the path the widgets once hard-coded; where the site doesn't
// ship a tool, its targets are null, and the widget
// shows the same content without the link (ui/widgets' links.services.test.tsx).
//
// Each site is installed on fresh modules: a page installs one site, once.
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SiteConfig, ToolManifest } from './types';

const page = () => Promise.resolve({ default: () => null });
const tool = (id: string, routes: [path: string, name: string][]): ToolManifest => ({
  id,
  title: id,
  description: `The ${id} tool.`,
  status: 'stable',
  routes: routes.map(([path, name]) => ({ path, component: page, name })),
});
const site = (name: string, tools: ToolManifest[]): SiteConfig => ({
  name,
  description: 'For the Services.link tests.',
  home: tools[0]?.routes[0]?.path ?? '/',
  nav: [],
  tools,
  backend: { kind: 'worker', url: 'https://api.example.invalid', discordClientId: 'test-client-id' },
});

const TRACKER = tool('tracker', [
  ['/tracker', 'import'],
  ['/tracker/settings', 'settings'],
  ['/tracker/explore', 'explore'],
]);
const CSV = tool('csv', [
  ['/csv/editor', 'editor'],
  ['/csv/community/:id', 'community'],
  ['/csv/mine', 'mine'],
]);
const GAMES = tool('games', [
  ['/games', 'overview'],
  ['/games/players/:id', 'player'],
  ['/games/:id', 'game'],
]);

/** What the widgets ask (target, params) and the path each once hard-coded. */
const WIDGET_LINKS: [target: string, params: Record<string, string | number> | undefined, old: string][] = [
  ['tracker:settings', undefined, '/tracker/settings'], // DataSourcePicker, UserSearch, DatasetsPlayers
  ['csv:community', { id: 'csv-1' }, '/csv/community/csv-1'], // CommunityCsvCard
  ['csv:editor', undefined, '/csv/editor'], // PublishFromEditorPicker
  ['games:game', { id: 7 }, '/games/7'], // GameCard
  ['games:player', { id: 'player-b' }, '/games/players/player-b'], // RoundLeaderboard, StandingsTable ×2
];

/** createServices() on `s`, installed on fresh modules, and that module graph's link(). */
async function servicesOn(s: SiteConfig) {
  vi.resetModules();
  vi.stubGlobal(
    'fetch',
    vi.fn(() => Promise.resolve(new Response('', { status: 503 }))),
  );
  const { installSite } = await import('./site');
  const { createServices } = await import('./services');
  const { link } = await import('./link');
  installSite(s);
  return { services: createServices(), link };
}

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe('createServices().link', () => {
  it('is the shell’s link(), the same function', async () => {
    const { services, link } = await servicesOn(site('Full site', [TRACKER, CSV, GAMES]));
    expect(services.link).toBe(link);
  });

  it('resolves the widgets’ five targets to their fixed paths on a site that ships their tools', async () => {
    const { services } = await servicesOn(site('Full site', [TRACKER, CSV, GAMES]));
    for (const [target, params, old] of WIDGET_LINKS) expect(services.link(target, params), target).toBe(old);
  });

  it('is null for the targets of a tool the site doesn’t ship, and still resolves the rest', async () => {
    const { services } = await servicesOn(site('Games only', [GAMES]));
    expect(WIDGET_LINKS.map(([target, params]) => services.link(target, params))).toEqual([null, null, null, '/games/7', '/games/players/player-b']);
  });

  it('is null for all five on a site with none of those tools', async () => {
    const { services } = await servicesOn(site('Another tool only', [tool('board', [['/board/:slug', 'board']])]));
    for (const [target, params] of WIDGET_LINKS) expect(services.link(target, params), target).toBeNull();
  });
});
