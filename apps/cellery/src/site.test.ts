// @vitest-environment jsdom
// Cellery's site against recorded lists, from its manifests: the registry takes it; its routes,
// redirects and route names, its nav, its flags and its Storage tab rules are the lists' (the
// shell's fixture of the tools' rules, TOOL_STORAGE_RULES, is what the real manifests carry, word for
// word; routes.test.ts renders the routes). Plus its config: the mock backend, the origin, the
// platform, the trackers sheet and the nav's classes in the stylesheet.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MOCK_SERVERS } from '@tpg-kit/client/mock';
import { assembleStorageRules, createSiteRegistry, type ToolManifest } from '@tpg-kit/shell';
import { navSafelist, navSourceInline } from '@tpg-kit/shell/tailwind';
import { COLOR_TOKENS } from '@tpg-kit/tokens';
import { describe, expect, it } from 'vitest';
import { RULES as STORAGE_RULES } from '../../../ui/shell/src/storage-rules.test-utils';
import { TOOL_STORAGE_RULES } from '../../../ui/shell/src/tool-storage-rules.test-utils';
import SITE_FLAGS from './__fixtures__/flags.json';
import site from './site.config';

const ACCENTS = COLOR_TOKENS.filter((token) => token.startsWith('accent-')).map((color) => ({ color }));
const MAIN_CSS = readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'main.css'), 'utf8');
const sha = (text: string) => createHash('sha256').update(text).digest('hex');
const registry = createSiteRegistry(site);

describe('the site', () => {
  it('passes the registry, with every tool in nav order and the unlisted ones after', () => {
    expect(site.tools.map((t) => `${t.id} ${t.status}${t.section ? ` ${t.section}` : ''}`)).toEqual([
      'proximity stable analysis',
      'hash unlisted',
      'pinpoint beta analysis',
      'csv stable csv',
      'tracker stable tracker',
      'games stable games',
      'host stable host',
      'star-pinpoint parked',
      'line-heat unlisted',
      'worldcup unlisted',
      'tournament unlisted',
      'data-lab unlisted',
      'boards unlisted',
      'verify unlisted',
      'guide unlisted',
    ]);
  });

  it('routes the recorded pages, each with its name (standalone and signed-in-only where the list has them)', () => {
    const shown = registry.routes.map((r) => `${r.toolId}:${r.name} ${r.path}${r.standalone ? ' standalone' : ''}${r.requiresAuth ? ' auth' : ''}`);
    expect(shown).toEqual([
      'proximity:analysis /analysis/proximity',
      'proximity:closest-single /closest/single',
      'proximity:closest-multi /closest/multi',
      'proximity:closest-group /closest/group',
      'proximity:midpoint-single /midpoint/single',
      'proximity:midpoint-multi /midpoint/multi',
      'proximity:midpoint-cities /midpoint/cities',
      'proximity:midpoint-egg /midpoint/egg',
      'proximity:midpoint-contours /midpoint/contours',
      'hash:hash /analysis/hash',
      'pinpoint:pinpoint /analysis/pinpoint',
      'csv:editor /csv/editor',
      'csv:mine /csv/mine auth',
      'csv:library /csv/community',
      'csv:community /csv/community/:id',
      'tracker:explore /tracker/explore',
      'tracker:connections /tracker/connections',
      'tracker:game /tracker/game',
      'tracker:aliases /tracker/aliases',
      'tracker:settings /tracker/settings',
      'games:overview /games',
      'games:mine /games/mine',
      'games:player /games/players/:id',
      'games:season-explorer /games/mystery-gauntlet-season-1',
      'games:season-stats /games/mystery-gauntlet-season-1/stats',
      'games:game /games/:id',
      'games:season /games/:id/seasons/:season',
      'games:admin /admin',
      'host:setup /host/setup auth',
      'host:generators /host/generators auth',
      'host:round /host/round auth',
      'host:communications /host/communications auth',
      'host:submissions /host/submissions auth',
      'host:leaderboard /host/leaderboard auth',
      'host:scoreboard /host/scoreboard auth',
      'host:configurations /host/configurations auth',
      'star-pinpoint:stars /analysis/stars',
      'line-heat:lines /analysis/lines',
      'worldcup:worldcup /closest/worldcup',
      'tournament:tournament /closest/tournament',
      'data-lab:data /labs/data',
      'boards:board /leaderboard/:slug/:tab?/:sub? standalone',
      'verify:verify /verify standalone',
      'guide:guide /guide',
    ]);
  });

  it('redirects the recorded URLs (the shell keeps the query and the hash, D47)', () => {
    expect(registry.redirects.map((r) => `${r.toolId} ${r.from} → ${r.to}`)).toEqual([
      'proximity /analysis → /analysis/proximity',
      'proximity /labs/analysis → /analysis/proximity',
      'proximity /poc/closest → /analysis/proximity',
      'proximity /midpoint/tools → /midpoint/single',
      'pinpoint /pinpoint → /analysis/pinpoint',
      'csv /editor → /csv/editor',
      'csv /poc/csv → /csv/editor',
      'tracker /tracker → /tracker/settings',
      'tracker /poc/explorer → /tracker/explore',
      'host /host → /host/round',
      'host /host/generate → /host/round',
    ]);
    expect(site.home).toBe('/analysis/proximity');
  });

  it('is on the mock backend, at its origin, with a whole platform', () => {
    expect(site.backend).toEqual({ kind: 'mock' });
    expect(site.servers).toBe(MOCK_SERVERS);
    expect(site.origin).toBe('https://tpg.odder.dev');
    expect(site.shortLinks).toBeUndefined();
    // D61: the contact a community CSV's page names is a channel, never a person's handle
    expect(site.contact).toBe('the TPG Tools channel on Discord');
    expect([site.name, site.description, site.shortName, site.logo]).toEqual(["Cellery's TPG Tools", 'Geospatial tools for TPG', 'TPG Tools', '/favicon.svg']);
    expect(site.platform?.dataUrl).toBe(new URL('/data/', document.baseURI).href);
    const workers = site.platform?.workers ?? {};
    expect(Object.keys(workers)).toEqual(['geocoder', 'trackerParse', 'photoDecode']);
    for (const spawn of Object.values(workers)) expect(typeof spawn).toBe('function');
    expect(typeof site.platform?.wasm?.module.init).toBe('function');
    expect(site.platform?.twemojiBaseUrl).toBe('https://cdn.jsdelivr.net/gh/twitter/twemoji@14.0.2/assets/svg');
  });

  it("reads the recorded trackers sheet (its SHA-256: the value is config's, never a test's)", () => {
    expect(sha(site.tracker?.defaultSheetUrl ?? '')).toBe('833d106e7deb6519c1e40c47cca89096c7c947c7db2f6ca94d691d3c93cc1f97');
  });

  it('names the classes its nav builds in its stylesheet, with those of every other accent', () => {
    const nav = navSafelist(site.nav);
    expect(nav.length).toBeGreaterThan(0);
    expect(MAIN_CSS).toContain(navSourceInline(ACCENTS));
    expect(nav.filter((cls) => !navSafelist(ACCENTS).includes(cls))).toEqual([]);
  });
});

/**
 * The recorded nav: each section's pages. Host's pages have no flag of their own: the nav hides the
 * whole section while signed out.
 */
const SITE_NAV: {
  id: string;
  defaultPath?: string;
  requiresAuth?: boolean;
  pages: { path: string; label: string; requiresAuth?: boolean; classic?: boolean; badge?: string }[];
}[] = [
  {
    id: 'analysis',
    defaultPath: '/analysis/proximity',
    pages: [
      { path: '/analysis/proximity', label: 'Proximity' },
      { path: '/analysis/pinpoint', label: 'Pinpoint', badge: 'Beta' },
      { path: '/closest/single', label: 'Closest · Single', classic: true },
      { path: '/closest/multi', label: 'Closest · Multi', classic: true },
      { path: '/closest/group', label: 'Closest · Group', classic: true },
      { path: '/midpoint/single', label: 'Midpoint · Single', classic: true },
      { path: '/midpoint/multi', label: 'Midpoint · Multi', classic: true },
      { path: '/midpoint/cities', label: 'Midpoint · Cities', classic: true },
      { path: '/midpoint/egg', label: 'Midpoint · Egg', classic: true },
    ],
  },
  {
    id: 'csv',
    pages: [
      { path: '/csv/editor', label: 'Editor' },
      { path: '/csv/mine', label: 'My CSV', requiresAuth: true },
      { path: '/csv/community', label: 'Community' },
    ],
  },
  {
    id: 'tracker',
    defaultPath: '/tracker/settings',
    pages: [
      { path: '/tracker/explore', label: 'Explore' },
      { path: '/tracker/connections', label: 'Connections' },
      { path: '/tracker/game', label: 'Game State' },
      { path: '/tracker/aliases', label: 'Aliases' },
      { path: '/tracker/settings', label: 'Settings' },
    ],
  },
  { id: 'games', pages: [{ path: '/games', label: 'Overview' }] },
  {
    id: 'host',
    requiresAuth: true,
    pages: [
      { path: '/host/setup', label: 'Setup' },
      { path: '/host/generators', label: 'Generators' },
      { path: '/host/round', label: 'Round' },
      { path: '/host/communications', label: 'Communications' },
      { path: '/host/submissions', label: 'Submissions' },
      { path: '/host/leaderboard', label: 'Leaderboard' },
      { path: '/host/scoreboard', label: 'Standings' },
      { path: '/host/configurations', label: 'Contexts' },
    ],
  },
];

describe('the nav', () => {
  const page = (e: { path: string; label: string; requiresAuth?: boolean; classic?: boolean; badge?: string | undefined }) =>
    `${e.label} ${e.path}${e.badge ? ` [${e.badge}]` : ''}${e.requiresAuth ? ' (signed in)' : ''}`;

  it('is the recorded nav: the same sections in order, each with its pages as tabs and under Classic (the tabs first)', () => {
    const now = registry.nav.filter((s) => s.id !== 'labs');
    expect(now.map((s) => [s.id, s.defaultPath, s.entries.filter((e) => !e.classic).map(page), s.entries.filter((e) => e.classic).map(page)])).toEqual(
      SITE_NAV.map((s) => {
        // A page of a signed-in-only section shows only when signed in.
        const pages = s.pages.map((p) => ({ ...p, requiresAuth: p.requiresAuth || s.requiresAuth }));
        return [s.id, s.defaultPath, pages.filter((p) => !p.classic).map(page), pages.filter((p) => p.classic).map(page)];
      }),
    );
  });

  it("has the recorded sections' labels, colours and icons (their SHA-256), the Classic tooltip, and Host for signed-in users", () => {
    const sections = registry.nav.filter((s) => s.id !== 'labs').map((s) => [s.id, s.label, s.color, s.icon]);
    expect(sha(JSON.stringify(sections))).toBe('e17a82abcea2766b3346c92c51f78002e031c0fc901c689d73b5112be5303691');
    expect(registry.nav.find((s) => s.id === 'analysis')?.classicTitle).toBe('The previous Closest & Midpoint pages, kept as they were');
    expect(registry.nav.filter((s) => s.requiresAuth).map((s) => s.id)).toEqual(['host']);
  });

  it('has a Labs section for the private tools, empty in the public site (so it is not shown)', () => {
    expect(registry.nav.at(-1)).toMatchObject({ id: 'labs', label: 'Labs', entries: [] });
  });

  it("gives the slots: the host's context menu and backup line, csv's My CSV link, proximity's share modal", () => {
    expect(registry.slots.subNav.map((s) => `${s.toolId} ${s.section}`)).toEqual(['host host']);
    expect(registry.slots.userMenu.map((u) => [u.toolId, typeof u.slot.status, u.slot.links])).toEqual([
      ['csv', 'undefined', [{ label: 'My CSV', path: '/csv/mine' }]],
      ['host', 'function', undefined],
    ]);
    expect(registry.slots.shareFallback?.toolId).toBe('proximity');
    expect(registry.starts.map((s) => s.toolId)).toEqual(['proximity']);
  });

  it('gives no round action: the Rig is a private tool (D56, D65), so the public Round page has no Rig button', () => {
    expect(registry.slots.roundAction).toBeNull();
  });
});

describe('the flags', () => {
  it("are the recorded list's four: the shell's analysisLinks and the host's three, each off with its recorded comment as the note", () => {
    const now = registry.flags.map(({ toolId, flag }) => ({ toolId, id: flag.id, default: flag.default, note: flag.note }));
    expect(now.map((f) => `${f.toolId ?? 'shell'} ${f.id}`)).toEqual(['shell analysisLinks', 'host fairDraw', 'host pairingFormats', 'host botHook']);
    const byId = new Map(now.map((f) => [f.id, f]));
    expect(SITE_FLAGS.map((f) => ({ id: f.id, default: f.default, note: f.note }))).toEqual(
      SITE_FLAGS.map((f) => {
        const flag = byId.get(f.id);
        return { id: flag?.id, default: flag?.default, note: flag?.note };
      }),
    );
    expect(now.length).toBe(SITE_FLAGS.length);
  });
});

describe('the Storage tab rules', () => {
  const summary = (rules: readonly { id: string; label: string; description: string; reclaimable: boolean }[]) =>
    rules.map(({ id, label, description, reclaimable }) => ({ id, label, description, reclaimable }));
  const mystery = TOOL_STORAGE_RULES.find((t) => t.id === 'mystery');
  const page: ToolManifest['routes'][number]['component'] = () => Promise.resolve({ default: () => null });
  /** The site with the private Mystery tool's rule, as its manifest carries it. */
  const withMystery = () =>
    createSiteRegistry({
      ...site,
      tools: [
        ...site.tools,
        {
          id: 'mystery',
          title: 'Mystery',
          description: 'A stand-in.',
          status: 'unlisted',
          routes: [{ path: '/closest/mystery', component: page }],
          storage: mystery?.rules ?? [],
        },
      ],
    });

  it("the shell's fixture of the tools' rules is the real manifests': the same rules, with the same code, but Mystery's (a private tool)", () => {
    const real = registry.storageRules;
    const fixture = TOOL_STORAGE_RULES.filter((t) => t.id !== 'mystery').flatMap((t) => t.rules.map((rule) => ({ toolId: t.id, rule })));
    const shape = (toolId: string, r: { id: string; order: number; label: string; description: string; reclaimable: boolean; test: unknown }) => [
      toolId,
      r.id,
      r.order,
      r.label,
      r.description,
      r.reclaimable,
      String(r.test),
    ];
    expect(real.map((r) => shape(r.toolId, r.rule)).sort()).toEqual(fixture.map((f) => shape(f.toolId, f.rule)).sort());
  });

  it("assemble to the recorded list but Mystery's, which the private tool brings (with it, the whole list)", () => {
    expect(summary(assembleStorageRules(registry.storageRules))).toEqual(summary(STORAGE_RULES.filter((r) => r.id !== 'mystery')));
    expect(summary(assembleStorageRules(withMystery().storageRules))).toEqual(summary(STORAGE_RULES));
  });

  it('classify every key the recorded tests name (and their neighbours) as the recorded list does', () => {
    const literals = STORAGE_RULES.flatMap((r) => [...r.test.toString().matchAll(/(['"`])((?:(?!\1).)*)\1/g)].map((m) => m[2] as string));
    const keys = [...new Set(literals.flatMap((l) => [l, `${l}x`, l.slice(0, -1), `x${l}`, `${l}_more`, l.toUpperCase()]))].sort();
    expect(keys.length).toBeGreaterThan(200);
    const take = (list: readonly { id: string; test: (k: string) => boolean }[], key: string) => list.find((r) => r.test(key))?.id ?? 'other';
    const rules = assembleStorageRules(withMystery().storageRules);
    expect(keys.map((k) => [k, take(rules, k)])).toEqual(keys.map((k) => [k, take(STORAGE_RULES, k)]));
  });
});
