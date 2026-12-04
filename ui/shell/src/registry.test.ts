import { describe, expect, it } from 'vitest';
import { defineSite, defineTool } from './define';
import { createRegistry, createSiteRegistry, RegistryError } from './registry';
import type { SiteConfig, ToolManifest } from './types';

// A page that's never rendered here: the registry only passes the loader through.
const page: ToolManifest['routes'][number]['component'] = () => Promise.resolve({ default: () => null });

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
  return {
    name: 'Test site',
    description: 'A site for the tests.',
    home: '/alpha',
    nav: [{ id: 'labs', label: 'Labs' }],
    tools,
    ...rest,
  };
}

/** The problems a call throws with, or a failure if it doesn't throw a RegistryError. */
function problemsOf(fn: () => unknown): string[] {
  try {
    fn();
  } catch (err) {
    expect(err).toBeInstanceOf(RegistryError);
    return (err as RegistryError).problems;
  }
  throw new Error('expected a RegistryError, but nothing was thrown');
}

const ROUTER = " to the router, which ignores case and a trailing slash and doesn't mind what a parameter is called";

describe('defineTool and defineSite', () => {
  it('return what they are given', () => {
    const one = tool('alpha');
    const two = [tool('alpha'), tool('beta')];
    expect(defineTool(one)).toBe(one);
    expect(defineTool(two)).toBe(two);
    const s = site([one]);
    expect(defineSite(s)).toBe(s);
  });
});

describe('createRegistry', () => {
  it('lists routes, redirects and nav entries per section', () => {
    const settings = () => Promise.resolve({ default: () => null });
    const registry = createRegistry([
      tool('alpha', {
        section: 'labs',
        routes: [
          { path: '/alpha', component: page },
          { path: '/alpha/settings', component: settings, title: 'Alpha settings' },
        ],
        redirects: { '/old-alpha': '/alpha', '/alpha/prefs': '/alpha/settings' },
      }),
      tool('beta', { section: 'labs', status: 'beta', requiresAuth: true }),
      tool('gamma', { section: 'games' }),
      tool('hidden', { section: 'labs', status: 'unlisted' }),
      tool('shelved', { section: 'labs', status: 'parked' }),
      tool('loose'), // no section
    ]);

    expect(registry.routes).toEqual([
      { path: '/alpha', toolId: 'alpha', title: 'Tool alpha', component: page, requiresAuth: false, standalone: false },
      { path: '/alpha/settings', toolId: 'alpha', title: 'Alpha settings', component: settings, requiresAuth: false, standalone: false },
      { path: '/beta', toolId: 'beta', title: 'Tool beta', component: page, requiresAuth: true, standalone: false },
      { path: '/gamma', toolId: 'gamma', title: 'Tool gamma', component: page, requiresAuth: false, standalone: false },
      { path: '/hidden', toolId: 'hidden', title: 'Tool hidden', component: page, requiresAuth: false, standalone: false },
      { path: '/shelved', toolId: 'shelved', title: 'Tool shelved', component: page, requiresAuth: false, standalone: false },
      { path: '/loose', toolId: 'loose', title: 'Tool loose', component: page, requiresAuth: false, standalone: false },
    ]);
    expect(registry.redirects).toEqual([
      { from: '/old-alpha', to: '/alpha', toolId: 'alpha' },
      { from: '/alpha/prefs', to: '/alpha/settings', toolId: 'alpha' },
    ]);
    // Unlisted, parked and section-less tools are routed (above) but not in the nav.
    expect(Object.fromEntries(registry.nav)).toEqual({
      labs: [
        {
          toolId: 'alpha',
          title: 'Tool alpha',
          description: 'What alpha is for.',
          path: '/alpha',
          status: 'stable',
          requiresAuth: false,
          label: 'Tool alpha',
          classic: false,
        },
        {
          toolId: 'beta',
          title: 'Tool beta',
          description: 'What beta is for.',
          path: '/beta',
          status: 'beta',
          requiresAuth: true,
          label: 'Tool beta',
          classic: false,
          badge: 'Beta',
        },
      ],
      games: [
        {
          toolId: 'gamma',
          title: 'Tool gamma',
          description: 'What gamma is for.',
          path: '/gamma',
          status: 'stable',
          requiresAuth: false,
          label: 'Tool gamma',
          classic: false,
        },
      ],
    });
  });

  it('accepts no tools at all', () => {
    expect(createRegistry([])).toEqual({ routes: [], redirects: [], nav: new Map() });
  });

  it('refuses a duplicate tool id', () => {
    const problems = problemsOf(() => createRegistry([tool('alpha'), tool('alpha', { routes: routes('/other') })]));
    expect(problems).toEqual(['tool id "alpha" is declared by 2 tools; ids must be unique']);
  });

  describe('paths claimed twice', () => {
    it('refuses a route path that two tools declare', () => {
      const problems = problemsOf(() => createRegistry([tool('alpha'), tool('beta', { routes: routes('/alpha') })]));
      expect(problems).toEqual(['route "/alpha" of tool "alpha" and route "/alpha" of tool "beta" claim the same path']);
    });

    it('refuses a route path that one tool declares twice', () => {
      const problems = problemsOf(() => createRegistry([tool('alpha', { routes: routes('/alpha', '/alpha') })]));
      expect(problems).toEqual(['route "/alpha" of tool "alpha" and route "/alpha" of tool "alpha" claim the same path']);
    });

    it('refuses a redirect from a path that is also a route', () => {
      const problems = problemsOf(() => createRegistry([tool('alpha'), tool('beta', { redirects: { '/alpha': '/beta' } })]));
      expect(problems).toEqual(['route "/alpha" of tool "alpha" and redirect "/alpha" of tool "beta" claim the same path']);
    });

    it("refuses a redirect from one of the tool's own routes", () => {
      const problems = problemsOf(() => createRegistry([tool('alpha', { routes: routes('/alpha', '/alpha/new'), redirects: { '/alpha': '/alpha/new' } })]));
      expect(problems).toEqual(['route "/alpha" of tool "alpha" and redirect "/alpha" of tool "alpha" claim the same path']);
    });

    it('(a) refuses the same redirect source in two tools', () => {
      const problems = problemsOf(() => createRegistry([tool('alpha', { redirects: { '/old': '/alpha' } }), tool('beta', { redirects: { '/old': '/beta' } })]));
      expect(problems).toEqual(['redirect "/old" of tool "alpha" and redirect "/old" of tool "beta" claim the same path']);
    });

    it('(c) compares paths the way the router matches them: case', () => {
      const problems = problemsOf(() => createRegistry([tool('alpha', { routes: routes('/a') }), tool('beta', { routes: routes('/A') })]));
      expect(problems).toEqual([`route "/a" of tool "alpha" and route "/A" of tool "beta" claim the same path${ROUTER}`]);
    });

    it('(c) compares paths the way the router matches them: a trailing slash', () => {
      const problems = problemsOf(() => createRegistry([tool('alpha', { routes: routes('/a') }), tool('beta', { redirects: { '/a/': '/beta' } })]));
      expect(problems).toEqual([`route "/a" of tool "alpha" and redirect "/a/" of tool "beta" claim the same path${ROUTER}`]);
    });

    it("(c) compares paths the way the router matches them: a parameter's name", () => {
      const problems = problemsOf(() => createRegistry([tool('alpha', { routes: routes('/x/:id') }), tool('beta', { routes: routes('/x/:slug') })]));
      expect(problems).toEqual([`route "/x/:id" of tool "alpha" and route "/x/:slug" of tool "beta" claim the same path${ROUTER}`]);
    });

    it('(c) compares paths the way the router matches them: an optional parameter, and a splat', () => {
      const problems = problemsOf(() =>
        createRegistry([
          tool('alpha', { routes: routes('/x/:id?') }),
          tool('beta', { routes: routes('/x') }),
          tool('gamma', { routes: routes('/y/*rest') }),
          tool('delta', { routes: routes('/y/*all') }),
        ]),
      );
      expect(problems).toEqual([
        `route "/x/:id?" of tool "alpha" and route "/x" of tool "beta" claim the same path${ROUTER}`,
        `route "/y/*rest" of tool "gamma" and route "/y/*all" of tool "delta" claim the same path${ROUTER}`,
      ]);
    });

    it('(c) control: paths the router tells apart pass', () => {
      expect(() =>
        createRegistry([
          tool('alpha', { routes: routes('/x/:id', '/x/:id/edit', '/x/new') }),
          tool('beta', { routes: routes('/xy', '/x-y'), redirects: { '/old-x': '/x/42' } }),
        ]),
      ).not.toThrow();
    });
  });

  describe('"/" is the shell\'s own', () => {
    it('(b) refuses a route or a redirect at "/"', () => {
      const problems = problemsOf(() => createRegistry([tool('alpha', { routes: routes('/alpha', '/') }), tool('beta', { redirects: { '/': '/beta' } })]));
      expect(problems).toEqual([
        'route "/" of tool "alpha" takes "/", which is the shell\'s own (it goes to the site\'s home)',
        'redirect "/" of tool "beta" takes "/", which is the shell\'s own (it goes to the site\'s home)',
        'route "/" of tool "alpha" and redirect "/" of tool "beta" claim the same path',
      ]);
    });

    it('(b) refuses paths that match "/" all the same: an optional parameter, a splat', () => {
      const problems = problemsOf(() => createRegistry([tool('alpha', { routes: routes('/:lang?') }), tool('beta', { routes: routes('/*all') })]));
      expect(problems).toEqual([
        'route "/:lang?" of tool "alpha" takes "/", which is the shell\'s own (it goes to the site\'s home)',
        'route "/*all" of tool "beta" takes "/", which is the shell\'s own (it goes to the site\'s home)',
      ]);
    });

    it('(b) control: a parameter right under "/" is fine', () => {
      expect(() => createRegistry([tool('alpha', { routes: routes('/:lang') })])).not.toThrow();
    });
  });

  describe('every path starts with "/"', () => {
    it('(e) refuses a route, a redirect source and a redirect target without one', () => {
      const problems = problemsOf(() =>
        createRegistry([tool('alpha', { routes: routes('alpha', '/alpha'), redirects: { old: '/alpha', '/older': 'alpha' } })]),
      );
      expect(problems).toEqual([
        'route "alpha" of tool "alpha" must start with "/"',
        'redirect "old" of tool "alpha" must start with "/"',
        'redirect "/older" of tool "alpha" goes to "alpha", which must start with "/"',
      ]);
    });

    it('(e) control: the same with the slashes passes', () => {
      expect(() =>
        createRegistry([tool('alpha', { routes: routes('/alpha', '/alpha/x'), redirects: { '/old': '/alpha', '/older': '/alpha/x' } })]),
      ).not.toThrow();
    });
  });

  describe('redirect targets', () => {
    it('refuses a redirect to a path that is no route', () => {
      const problems = problemsOf(() => createRegistry([tool('alpha', { redirects: { '/old': '/nowhere' } })]));
      expect(problems).toEqual(['redirect "/old" → "/nowhere" of tool "alpha" lands on no route']);
    });

    it('refuses a redirect to another redirect (only routes are targets)', () => {
      const problems = problemsOf(() => createRegistry([tool('alpha', { redirects: { '/older': '/old', '/old': '/alpha' } })]));
      expect(problems).toEqual(['redirect "/older" → "/old" of tool "alpha" lands on no route']);
    });

    it('accepts a redirect to "/", which the shell sends to the site\'s home', () => {
      expect(createRegistry([tool('alpha', { redirects: { '/old': '/', '/older': '//' } })]).redirects).toEqual([
        { from: '/old', to: '/', toolId: 'alpha' },
        { from: '/older', to: '//', toolId: 'alpha' },
      ]);
    });

    it('refuses a redirect with a parameter or a splat, on either side', () => {
      const problems = problemsOf(() =>
        createRegistry([
          tool('alpha', {
            routes: routes('/alpha', '/a/:id'),
            redirects: { '/old/:id': '/a/:id', '/older': '/a/:id', '/oldest/:id?': '/alpha', '/files/*rest': '/alpha' },
          }),
        ]),
      );
      expect(problems).toEqual([
        'redirect "/old/:id" → "/a/:id" of tool "alpha" has a parameter: param redirects aren\'t supported yet',
        'redirect "/older" → "/a/:id" of tool "alpha" has a parameter: param redirects aren\'t supported yet',
        'redirect "/oldest/:id?" → "/alpha" of tool "alpha" has a parameter: param redirects aren\'t supported yet',
        'redirect "/files/*rest" → "/alpha" of tool "alpha" has a parameter: param redirects aren\'t supported yet',
      ]);
    });

    it('refuses a redirect source with a query or a hash: the router never matches one', () => {
      const problems = problemsOf(() =>
        createRegistry([tool('alpha', { redirects: { '/old?tab=map': '/alpha', '/older#top': '/alpha', '/oldest?': '/alpha' } })]),
      );
      expect(problems).toEqual([
        'redirect "/old?tab=map" → "/alpha" of tool "alpha": a redirect source can\'t carry a query or hash (the router matches the path only)',
        'redirect "/older#top" → "/alpha" of tool "alpha": a redirect source can\'t carry a query or hash (the router matches the path only)',
        'redirect "/oldest?" → "/alpha" of tool "alpha": a redirect source can\'t carry a query or hash (the router matches the path only)',
      ]);
    });

    it('refuses a redirect target with a query or a hash', () => {
      const problems = problemsOf(() => createRegistry([tool('alpha', { redirects: { '/old': '/alpha?tab=map', '/older': '/alpha#top', '/oldest': '/?x' } })]));
      expect(problems).toEqual([
        'redirect "/old" → "/alpha?tab=map" of tool "alpha": redirect targets can\'t carry a query or hash yet',
        'redirect "/older" → "/alpha#top" of tool "alpha": redirect targets can\'t carry a query or hash yet',
        'redirect "/oldest" → "/?x" of tool "alpha": redirect targets can\'t carry a query or hash yet',
      ]);
    });

    it('control: a target the router sends to a route passes (case, a slash, a parameter)', () => {
      expect(() =>
        createRegistry([
          tool('alpha', {
            routes: routes('/alpha', '/x/:id'),
            redirects: { '/a': '/ALPHA', '/b': '/alpha/', '/c': '/x/42' },
          }),
        ]),
      ).not.toThrow();
    });
  });

  it('reports every problem at once', () => {
    const problems = problemsOf(() =>
      createRegistry([tool('alpha', { redirects: { '/beta': '/gone' } }), tool('alpha', { routes: routes('/beta') }), tool('beta')]),
    );
    expect(problems).toEqual([
      'tool id "alpha" is declared by 2 tools; ids must be unique',
      'route "/beta" of tool "alpha", route "/beta" of tool "beta" and redirect "/beta" of tool "alpha" claim the same path',
      'redirect "/beta" → "/gone" of tool "alpha" lands on no route',
    ]);
  });

  it('puts every problem in the error message', () => {
    expect(() => createRegistry([tool('alpha'), tool('alpha')])).toThrow(
      /^The tool registry has 2 problems:\n {2}- tool id "alpha" is declared by 2 tools; ids must be unique\n {2}- route "\/alpha" of tool "alpha" and route "\/alpha" of tool "alpha" claim the same path$/,
    );
  });
});

describe('createSiteRegistry', () => {
  it("orders the nav by the site's sections and keeps their labels", () => {
    const registry = createSiteRegistry(
      site([tool('alpha', { section: 'labs' }), tool('gamma', { section: 'games' })], {
        nav: [
          { id: 'games', label: 'Games' },
          { id: 'labs', label: 'Labs' },
          { id: 'host', label: 'Host', requiresAuth: true },
        ],
      }),
    );
    expect(registry.nav.map((s) => [s.id, s.label, s.requiresAuth, s.entries.map((e) => e.toolId)])).toEqual([
      ['games', 'Games', undefined, ['gamma']],
      ['labs', 'Labs', undefined, ['alpha']],
      ['host', 'Host', true, []],
    ]);
    expect(registry.routes.map((r) => r.path)).toEqual(['/alpha', '/gamma']);
    expect(registry.redirects).toEqual([]);
  });

  it("refuses a tool in a section the site's nav doesn't define", () => {
    const problems = problemsOf(() => createSiteRegistry(site([tool('alpha', { section: 'labs' }), tool('beta', { section: 'games' })])));
    expect(problems).toEqual(['tool "beta" is in section "games", which the site\'s nav doesn\'t define (it has "labs")']);
  });

  it('checks the section of unlisted and parked tools too', () => {
    const problems = problemsOf(() => createSiteRegistry(site([tool('alpha', { section: 'attic', status: 'parked' })], { nav: [] })));
    expect(problems).toEqual(['tool "alpha" is in section "attic", which the site\'s nav doesn\'t define (it has none)']);
  });

  it('(f) refuses a nav section id defined twice', () => {
    const problems = problemsOf(() =>
      createSiteRegistry(
        site([tool('alpha', { section: 'labs' })], {
          nav: [
            { id: 'labs', label: 'Labs' },
            { id: 'games', label: 'Games' },
            { id: 'labs', label: 'More labs' },
          ],
        }),
      ),
    );
    expect(problems).toEqual(['nav section id "labs" is defined 2 times; ids must be unique']);
  });

  it('(f) control: distinct section ids pass', () => {
    expect(() =>
      createSiteRegistry(
        site([tool('alpha', { section: 'labs' })], {
          nav: [
            { id: 'labs', label: 'Labs' },
            { id: 'games', label: 'Labs' },
          ],
        }),
      ),
    ).not.toThrow();
  });

  it('(d) refuses a home that is no route (a redirect source is not enough)', () => {
    expect(problemsOf(() => createSiteRegistry(site([tool('alpha')], { home: '/nowhere' })))).toEqual(['the site\'s home "/nowhere" is no route']);
    expect(problemsOf(() => createSiteRegistry(site([tool('alpha', { redirects: { '/start': '/alpha' } })], { home: '/start' })))).toEqual([
      'the site\'s home "/start" is no route',
    ]);
  });

  it('(d) control: a home the router sends to a route passes', () => {
    expect(() => createSiteRegistry(site([tool('alpha')], { home: '/Alpha/' }))).not.toThrow();
    expect(() => createSiteRegistry(site([tool('alpha', { routes: routes('/alpha/:tab') })], { home: '/alpha/overview' }))).not.toThrow();
  });

  it('(e) refuses a home without a leading "/"', () => {
    expect(problemsOf(() => createSiteRegistry(site([tool('alpha')], { home: 'alpha' })))).toEqual(['the site\'s home "alpha" must start with "/"']);
  });

  it("reports the registry's problems and the site's together", () => {
    const problems = problemsOf(() => createSiteRegistry(site([tool('alpha'), tool('alpha', { section: 'games' })], { home: '/gone' })));
    expect(problems).toEqual([
      'tool id "alpha" is declared by 2 tools; ids must be unique',
      'route "/alpha" of tool "alpha" and route "/alpha" of tool "alpha" claim the same path',
      'tool "alpha" is in section "games", which the site\'s nav doesn\'t define (it has "labs")',
      'the site\'s home "/gone" is no route',
    ]);
  });
});
