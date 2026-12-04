// The registry's checks and outputs added with the full shell (D47): the shell's own paths,
// equal-score overlaps, flags, route names, route-level nav entries, slots, start hooks and the
// site's new fields. registry.test.ts covers the skeleton's checks.
import { describe, expect, it } from 'vitest';
import { createRegistry, createSiteRegistry, RegistryError } from './registry';
import type { FlagDefinition, SiteConfig, ToolManifest } from './types';

const page: ToolManifest['routes'][number]['component'] = () => Promise.resolve({ default: () => null });
const lazy = () => Promise.resolve({ default: () => null });

function tool(id: string, rest: Partial<ToolManifest> = {}): ToolManifest {
  return {
    id,
    title: `Tool ${id}`,
    description: `What ${id} is for.`,
    status: 'stable',
    routes: [{ path: `/${id}`, component: page }],
    ...rest,
  };
}
const routes = (...paths: string[]) => paths.map((path) => ({ path, component: page }));

function site(tools: ToolManifest[], rest: Partial<SiteConfig> = {}): SiteConfig {
  return { name: 'Test site', description: 'A site for the tests.', home: '/alpha', nav: [{ id: 'labs', label: 'Labs' }], tools, ...rest };
}

function problemsOf(fn: () => unknown): string[] {
  try {
    fn();
  } catch (err) {
    expect(err).toBeInstanceOf(RegistryError);
    return (err as RegistryError).problems;
  }
  throw new Error('expected a RegistryError, but nothing was thrown');
}

const flag = (id: string, rest: Partial<FlagDefinition> = {}): FlagDefinition => ({ id, default: false, note: `What ${id} gates.`, ...rest });

describe("the shell's own paths", () => {
  it('refuses a route or a redirect that would take /auth/callback or /s/:code', () => {
    const problems = problemsOf(() =>
      createRegistry([
        tool('alpha', { routes: routes('/alpha', '/auth/callback', '/s/:id', '/S/new') }),
        tool('beta', { redirects: { '/auth/Callback/': '/beta' } }),
      ]),
    );
    // /s/:id and /S/new overlap each other too, but the static one scores higher (8 to 7): no tie.
    expect(problems).toEqual([
      `route "/auth/callback" of tool "alpha" would take paths of "/auth/callback", which is the shell's own (the sign-in's return)`,
      `redirect "/auth/Callback/" of tool "beta" would take paths of "/auth/callback", which is the shell's own (the sign-in's return)`,
      `route "/s/:id" of tool "alpha" would take paths of "/s/:code", which is the shell's own (short links)`,
      `route "/S/new" of tool "alpha" would take paths of "/s/:code", which is the shell's own (short links)`,
      `route "/auth/callback" of tool "alpha" and redirect "/auth/Callback/" of tool "beta" claim the same path to the router, which ignores case and a trailing slash and doesn't mind what a parameter is called`,
    ]);
  });

  it('refuses a route that ties with /s/:code (a parameter, then a static segment: 7 each)', () => {
    expect(problemsOf(() => createRegistry([tool('alpha', { routes: routes('/alpha', '/:lang/about') })]))).toEqual([
      `route "/:lang/about" of tool "alpha" would take paths of "/s/:code", which is the shell's own (short links)`,
    ]);
  });

  it('control: a route that overlaps them with a lower score never takes their paths, and /s alone is free', () => {
    expect(() => createRegistry([tool('alpha', { routes: routes('/alpha', '/:section/:page', '/s', '/auth', '/s/:code/edit') })])).not.toThrow();
  });
});

describe('equal-score overlaps', () => {
  it('refuses two patterns that match one path with the same score, across tools or within one', () => {
    const problems = problemsOf(() =>
      createRegistry([
        tool('alpha', { routes: routes('/k/a/:x', '/m/:n/*rest') }),
        tool('beta', { routes: routes('/k/:y/b', '/:m/n/*all') }),
        tool('gamma', { routes: routes('/p/:q/r', '/p/r/:q') }),
      ]),
    );
    // Scores: /k/a/:x and /k/:y/b 11 each; the splats 6 each (two fixed segments); /p/:q/r and /p/r/:q 11.
    expect(problems).toEqual([
      'route "/k/a/:x" of tool "alpha" and route "/k/:y/b" of tool "beta" both match "/k/a/b" with the same score, so the router would take whichever is declared first',
      'route "/m/:n/*rest" of tool "alpha" and route "/:m/n/*all" of tool "beta" both match "/m/n" with the same score, so the router would take whichever is declared first',
      'route "/p/:q/r" of tool "gamma" and route "/p/r/:q" of tool "gamma" both match "/p/r/r" with the same score, so the router would take whichever is declared first',
    ]);
  });

  it('lets a splat take nothing: /a/*rest ties with /:x through /a (3 each)', () => {
    expect(problemsOf(() => createRegistry([tool('alpha', { routes: routes('/alpha', '/a/*rest') }), tool('beta', { routes: routes('/:x') })]))).toEqual([
      'route "/a/*rest" of tool "alpha" and route "/:x" of tool "beta" both match "/a" with the same score, so the router would take whichever is declared first',
    ]);
  });

  it('counts an optional parameter as both its paths: /p/:s/:t? ties with /:y/b through /p/:s (7 each)', () => {
    // /:y/b also ties with the shell's /s/:code through /s/b.
    expect(
      problemsOf(() => createRegistry([tool('alpha', { routes: routes('/alpha', '/p/:s/:t?') }), tool('beta', { routes: routes('/beta', '/:y/b') })])),
    ).toEqual([
      `route "/:y/b" of tool "beta" would take paths of "/s/:code", which is the shell's own (short links)`,
      'route "/p/:s/:t?" of tool "alpha" and route "/:y/b" of tool "beta" both match "/p/b" with the same score, so the router would take whichever is declared first',
    ]);
    // control: /q/:y/b (11) never ties with /p/:s/:t? (7 and 10), and they don't overlap anyway.
    expect(() => createRegistry([tool('alpha', { routes: routes('/alpha', '/p/:s/:t?', '/q/:y/b') })])).not.toThrow();
  });

  // A known limit (README): a third route that covers the whole overlap isn't considered. The router
  // would send /k/a/b to the static route, so the two patterns never tie, but the registry refuses them.
  it('known limit: refuses a tie even when a third route covers the whole overlap (conservative)', () => {
    expect(problemsOf(() => createRegistry([tool('alpha', { routes: routes('/k/a/:x', '/k/a/b') }), tool('beta', { routes: routes('/k/:y/b') })]))).toEqual([
      'route "/k/a/:x" of tool "alpha" and route "/k/:y/b" of tool "beta" both match "/k/a/b" with the same score, so the router would take whichever is declared first',
    ]);
  });

  it('control: overlaps the router tells apart by score pass (static beats a parameter, more segments beat a splat)', () => {
    expect(() =>
      createRegistry([
        tool('alpha', { routes: routes('/games/:id', '/games/mine', '/x/*rest', '/x/:a/:b', '/a/:x') }),
        tool('beta', { routes: routes('/:y/:z'), redirects: { '/old': '/a/1' } }),
      ]),
    ).not.toThrow();
  });
});

describe('flags', () => {
  it('collects the shell’s and the tools’ declarations, shell first, and lets a tool be gated by any of them', () => {
    const reg = createSiteRegistry(
      site([
        tool('alpha', { section: 'labs', flags: [flag('fairDraw'), flag('botHook', { default: true })], flag: 'fairDraw' }),
        tool('beta', { flag: 'analysisLinks' }),
        tool('gamma', { flag: 'botHook' }),
      ]),
    );
    expect(reg.flags.map((f) => [f.toolId, f.flag.id, f.flag.default])).toEqual([
      [null, 'analysisLinks', false],
      ['alpha', 'fairDraw', false],
      ['alpha', 'botHook', true],
    ]);
    expect(reg.routes.map((r) => [r.path, r.flag])).toEqual([
      ['/alpha', 'fairDraw'],
      ['/beta', 'analysisLinks'],
      ['/gamma', 'botHook'],
    ]);
  });

  it('refuses a tool gated by a flag nothing declares', () => {
    expect(problemsOf(() => createRegistry([tool('alpha', { flag: 'nope', flags: [flag('fairDraw')] })]))).toEqual([
      'tool "alpha" is gated by flag "nope", which nothing declares (declared: "analysisLinks", "fairDraw")',
    ]);
  });

  it('refuses a flag declared twice, by two tools or by a tool and the shell', () => {
    expect(problemsOf(() => createRegistry([tool('alpha', { flags: [flag('analysisLinks'), flag('x')] }), tool('beta', { flags: [flag('x')] })]))).toEqual([
      'flag "analysisLinks" is declared by the shell and tool "alpha"; flag ids must be unique',
      'flag "x" is declared by tool "alpha" and tool "beta"; flag ids must be unique',
    ]);
  });

  it('refuses a malformed declaration, and leaves it undeclared', () => {
    const bad = [flag('has-dash'), flag('ok', { default: 'no' as unknown as boolean }), flag('quiet', { note: ' ' }), 'flag' as unknown as FlagDefinition];
    expect(problemsOf(() => createRegistry([tool('alpha', { flags: bad, flag: 'ok' })]))).toEqual([
      'tool "alpha" declares a malformed flag: its id "has-dash" must be letters and digits, starting with a letter',
      'tool "alpha" declares a malformed flag: flag "ok"\'s default must be true or false',
      'tool "alpha" declares a malformed flag: flag "quiet" needs a note (what it gates, why it\'s off, what turning it on brings back)',
      'tool "alpha" declares a malformed flag: it must be an object with an id, a default and a note',
      'tool "alpha" is gated by flag "ok", which nothing declares (declared: "analysisLinks")',
    ]);
  });
});

describe('routes', () => {
  it('carry the auth, standalone, name and flag of their route and tool', () => {
    const reg = createRegistry([
      tool('alpha', {
        requiresAuth: true,
        routes: [
          { path: '/alpha', component: page, name: 'home' },
          { path: '/alpha/board', component: page, standalone: true },
        ],
      }),
      tool('beta', {
        routes: [
          { path: '/beta', component: page, requiresAuth: true },
          { path: '/beta/open', component: page },
        ],
      }),
    ]);
    expect(reg.routes.map(({ path, requiresAuth, standalone, name }) => ({ path, requiresAuth, standalone, name }))).toEqual([
      { path: '/alpha', requiresAuth: true, standalone: false, name: 'home' },
      { path: '/alpha/board', requiresAuth: true, standalone: true, name: undefined },
      { path: '/beta', requiresAuth: true, standalone: false, name: undefined },
      { path: '/beta/open', requiresAuth: false, standalone: false, name: undefined },
    ]);
  });

  it('refuses a malformed route name, and a name used twice in one tool (two tools may share one)', () => {
    const problems = problemsOf(() =>
      createRegistry([
        tool('alpha', {
          routes: [
            { path: '/alpha', component: page, name: 'main' },
            { path: '/alpha/b', component: page, name: 'main' },
            { path: '/alpha/c', component: page, name: 'Has:Colon' },
          ],
        }),
        tool('beta', { routes: [{ path: '/beta', component: page, name: 'main' }] }),
      ]),
    );
    expect(problems).toEqual([
      'tool "alpha" names two routes "main" ("/alpha" and "/alpha/b"); route names must be unique within a tool',
      'route "/alpha/c" of tool "alpha" is named "Has:Colon"; a route name is lower-case letters, digits and dashes',
    ]);
  });
});

describe('nav entries', () => {
  it('list each route with a nav entry, with its label, badge, classic flag and auth; a beta tool’s pages say "Beta"', () => {
    const reg = createSiteRegistry(
      site(
        [
          tool('alpha', {
            section: 'labs',
            routes: [
              { path: '/alpha', component: page, nav: { label: 'Main' }, name: 'main' },
              { path: '/alpha/old', component: page, nav: { label: 'Old one', classic: true } },
              { path: '/alpha/mine', component: page, nav: { label: 'Mine' }, requiresAuth: true },
              { path: '/alpha/unlisted', component: page },
            ],
          }),
          tool('beta', {
            section: 'labs',
            status: 'beta',
            routes: [
              { path: '/beta', component: page, nav: { label: 'Beta page' } },
              { path: '/beta/2', component: page, nav: { label: 'Second', badge: 'New' } },
            ],
          }),
          tool('gamma', { section: 'labs', classic: true }),
        ],
        {},
      ),
    );
    expect(
      reg.nav[0]?.entries.map(({ toolId, path, label, classic, badge, requiresAuth, routeName }) => ({
        toolId,
        path,
        label,
        classic,
        badge,
        requiresAuth,
        routeName,
      })),
    ).toEqual([
      { toolId: 'alpha', path: '/alpha', label: 'Main', classic: false, badge: undefined, requiresAuth: false, routeName: 'main' },
      { toolId: 'alpha', path: '/alpha/old', label: 'Old one', classic: true, badge: undefined, requiresAuth: false, routeName: undefined },
      { toolId: 'alpha', path: '/alpha/mine', label: 'Mine', classic: false, badge: undefined, requiresAuth: true, routeName: undefined },
      { toolId: 'beta', path: '/beta', label: 'Beta page', classic: false, badge: 'Beta', requiresAuth: false, routeName: undefined },
      { toolId: 'beta', path: '/beta/2', label: 'Second', classic: false, badge: 'New', requiresAuth: false, routeName: undefined },
      { toolId: 'gamma', path: '/gamma', label: 'Tool gamma', classic: true, badge: undefined, requiresAuth: false, routeName: undefined },
    ]);
  });

  it('carry their tool’s flag, for the nav to list them only while it’s on', () => {
    const reg = createSiteRegistry(
      site([
        tool('alpha', { section: 'labs' }),
        tool('beta', {
          section: 'labs',
          flag: 'analysisLinks',
          routes: [
            { path: '/beta', component: page, nav: { label: 'B' } },
            { path: '/beta/2', component: page, nav: { label: 'B2' } },
          ],
        }),
      ]),
    );
    expect(reg.nav[0]?.entries.map((e) => [e.path, e.flag])).toEqual([
      ['/alpha', undefined],
      ['/beta', 'analysisLinks'],
      ['/beta/2', 'analysisLinks'],
    ]);
    expect('flag' in (reg.nav[0]?.entries[0] ?? {})).toBe(false);
  });

  it('refuses a malformed nav entry, and one on a tool without a section', () => {
    const problems = problemsOf(() =>
      createRegistry([
        tool('alpha', {
          section: 'labs',
          routes: [
            { path: '/alpha', component: page, nav: { label: '' } },
            { path: '/alpha/b', component: page, nav: 'B' as unknown as { label: string } },
            { path: '/alpha/c', component: page, nav: { label: 'C', badge: 1 as unknown as string } },
            { path: '/alpha/d', component: page, nav: { label: 'D', classic: 'yes' as unknown as boolean } },
          ],
        }),
        tool('beta', { routes: [{ path: '/beta', component: page, nav: { label: 'Beta' } }] }),
      ]),
    );
    expect(problems).toEqual([
      'route "/alpha" of tool "alpha" has a malformed nav entry: its label must be a non-empty string',
      'route "/alpha/b" of tool "alpha" has a malformed nav entry: it must be an object with a label',
      'route "/alpha/c" of tool "alpha" has a malformed nav entry: its badge must be a string',
      'route "/alpha/d" of tool "alpha" has a malformed nav entry: classic must be true or false',
      'route "/beta" of tool "beta" is listed in the nav, but the tool has no section',
    ]);
  });
});

describe('slots', () => {
  it('collects the subNav, userMenu, shareFallback and roundAction slots', () => {
    const Status = () => null;
    const reg = createSiteRegistry(
      site([
        tool('alpha', { section: 'labs', slots: { subNav: lazy, userMenu: { status: Status } } }),
        tool('beta', { routes: routes('/beta', '/beta/mine'), slots: { userMenu: { links: [{ label: 'Mine', path: '/beta/mine' }] }, shareFallback: lazy } }),
        tool('gamma', { slots: { roundAction: lazy } }),
      ]),
    );
    expect(reg.slots).toEqual({
      subNav: [{ section: 'labs', toolId: 'alpha', load: lazy }],
      userMenu: [
        { toolId: 'alpha', slot: { status: Status } },
        { toolId: 'beta', slot: { links: [{ label: 'Mine', path: '/beta/mine' }] } },
      ],
      shareFallback: { toolId: 'beta', load: lazy },
      roundAction: { toolId: 'gamma', load: lazy },
    });
    expect(createSiteRegistry(site([tool('alpha')])).slots.roundAction).toBeNull();
  });

  it('refuses malformed slots, each part', () => {
    const problems = problemsOf(() =>
      createRegistry([
        tool('a', { slots: 'subNav' as unknown as ToolManifest['slots'] }),
        tool('b', { slots: { subNav: lazy, menu: lazy } as unknown as ToolManifest['slots'] }),
        tool('c', {
          section: 'labs',
          slots: { subNav: 'x' as unknown as typeof lazy, shareFallback: 1 as unknown as typeof lazy, roundAction: {} as unknown as typeof lazy },
        }),
        tool('d', { slots: { userMenu: [] as unknown as object } }),
        tool('e', {
          slots: {
            userMenu: {
              status: 'line' as unknown as () => null,
              links: [
                { label: '', path: '/e' },
                { label: 'Rel', path: 'e' },
                { label: 'Gone', path: '/nowhere' },
              ],
              extra: 1,
            } as unknown as object,
          },
        }),
        tool('f', { slots: { userMenu: { links: 'x' } as unknown as object } }),
      ]),
    );
    expect(problems).toEqual([
      'tool "a" has a malformed slot: slots must be an object',
      'tool "b" has a malformed slot: "menu" is not a slot (the slots are "subNav", "userMenu", "shareFallback" and "roundAction")',
      'tool "b" has a malformed slot: subNav needs the tool to have a section (it shows while that section is active)',
      'tool "c" has a malformed slot: subNav must be a function that loads a component',
      'tool "c" has a malformed slot: shareFallback must be a function that loads a component',
      'tool "c" has a malformed slot: roundAction must be a function that loads a component',
      'tool "d" has a malformed slot: userMenu must be an object',
      'tool "e" has a malformed slot: userMenu.extra isn\'t part of it (it has "status" and "links")',
      'tool "e" has a malformed slot: userMenu.status must be a component (a function)',
      'tool "e" has a malformed slot: userMenu.links[0] needs a label',
      'tool "e" has a malformed slot: userMenu.links[1] goes to "e", which must start with "/"',
      'tool "e" has a malformed slot: userMenu.links[2] goes to "/nowhere", which is no route',
      'tool "f" has a malformed slot: userMenu.links must be a list',
    ]);
  });

  it('refuses two shareFallbacks or two roundActions in a site and two subNavs in a section', () => {
    const problems = problemsOf(() =>
      createRegistry([
        tool('a', { section: 'labs', slots: { subNav: lazy, shareFallback: lazy } }),
        tool('b', { section: 'labs', slots: { subNav: lazy, shareFallback: lazy } }),
        tool('c', { section: 'other', slots: { subNav: lazy, roundAction: lazy } }),
        tool('d', { slots: { roundAction: lazy } }),
      ]),
    );
    expect(problems).toEqual([
      'tool "a" and tool "b" each give a shareFallback slot; a site has at most one',
      'tool "c" and tool "d" each give a roundAction slot; a site has at most one',
      'tool "a" and tool "b" each give a subNav slot for section "labs"; a section has at most one',
    ]);
  });
});

describe('start hooks', () => {
  it('are collected in tool order, and refused when not a function', () => {
    const one = () => {};
    const reg = createSiteRegistry(site([tool('alpha', { start: one }), tool('beta')]));
    expect(reg.starts).toEqual([{ toolId: 'alpha', start: one }]);
    expect(problemsOf(() => createRegistry([tool('alpha', { start: 'go' as unknown as () => void })]))).toEqual(['tool "alpha"\'s start must be a function']);
  });
});

describe("the site's new fields", () => {
  it('pass when well formed', () => {
    expect(() =>
      createSiteRegistry(
        site([tool('alpha', { routes: routes('/alpha', '/alpha/mine') })], {
          nav: [{ id: 'labs', label: 'Labs', color: 'accent-blue', icon: 'M0 0', defaultPath: '/alpha/mine', classicTitle: 'Older pages' }],
          auth: { home: '/alpha/mine' },
          backend: { kind: 'worker', url: 'https://api.example.invalid', discordClientId: 'client-id-a' },
          platform: { dataUrl: 'https://site.example.invalid/data/' },
          dev: true,
          logo: '/logo.svg',
          shortName: 'Test',
        }),
      ),
    ).not.toThrow();
    expect(() => createSiteRegistry(site([tool('alpha')], { backend: { kind: 'mock' } }))).not.toThrow();
  });

  it('refuse a defaultPath or auth home that is no route, a malformed backend and a dataUrl that is not absolute and ending in "/"', () => {
    const problems = problemsOf(() =>
      createSiteRegistry(
        site([tool('alpha')], {
          nav: [
            { id: 'labs', label: 'Labs', defaultPath: '/nowhere' },
            { id: 'games', label: 'Games', defaultPath: 'alpha' },
          ],
          auth: { home: '/gone' },
          backend: { kind: 'worker', url: '/relative', discordClientId: 'x' },
          platform: { dataUrl: 'https://site.example.invalid/data' },
        }),
      ),
    );
    expect(problems).toEqual([
      'nav section "labs"\'s defaultPath "/nowhere" is no route',
      'nav section "games"\'s defaultPath "alpha" must start with "/"',
      'the site\'s auth.home "/gone" is no route',
      'the site\'s backend is malformed: its url "/relative" must be an absolute http(s) URL',
      'the site\'s platform.dataUrl "https://site.example.invalid/data" must be an absolute URL ending in "/"',
    ]);
    expect(
      problemsOf(() => createSiteRegistry(site([tool('alpha')], { backend: { kind: 'worker', url: 'https://api.example.invalid', discordClientId: ' ' } }))),
    ).toEqual(["the site's backend is malformed: a worker backend needs a discordClientId"]);
    expect(
      problemsOf(() =>
        createSiteRegistry(site([tool('alpha')], { backend: { kind: 'cloud' } as unknown as SiteConfig['backend'], platform: { dataUrl: 'data/' } })),
      ),
    ).toEqual([
      'the site\'s backend is malformed: its kind must be "worker" or "mock", not "cloud"',
      'the site\'s platform.dataUrl "data/" must be an absolute URL ending in "/"',
    ]);
  });

  it('take an origin and a short-link origin (D60), and refuse one with a path, a "/" at the end, or another scheme', () => {
    expect(() =>
      createSiteRegistry(site([tool('alpha')], { origin: 'https://site.example.invalid', shortLinks: { origin: 'http://s.example.invalid:8080' } })),
    ).not.toThrow();
    const origin = (value: string) =>
      `the site's origin ${JSON.stringify(value)} must be an http(s) origin: a scheme and a host, with no path and no "/" at the end`;
    const short = (value: string) => origin(value).replace("the site's origin", "the site's shortLinks.origin");
    for (const bad of [
      'https://site.example.invalid/',
      'https://site.example.invalid/app',
      'site.example.invalid',
      'ftp://site.example.invalid',
      'https://site.example.invalid?x=1',
      'HTTPS://Site.example.invalid',
      '',
    ]) {
      expect(problemsOf(() => createSiteRegistry(site([tool('alpha')], { origin: bad, shortLinks: { origin: bad } })))).toEqual([origin(bad), short(bad)]);
    }
  });
});
