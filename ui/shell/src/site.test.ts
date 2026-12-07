// The site install (D47): once, at start, before the first render. It checks the manifests, starts
// the flags over every declaration (the URL first, then storage), installs the platform (with the
// settings store's getters), starts the sign-in, then the other stores, and runs the tools' start()
// in order, logging a failure with the tool's id.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SiteConfig, ToolManifest } from './types';

// The platform is platform.test.ts's: here it's only seen being installed. A light stand-in, so the
// install doesn't load every package the real one reaches.
vi.mock('./platform', () => ({ installPlatform: vi.fn() }));
// The sign-in's start is auth/start's (its tests: auth/*.test.ts, api/site-api.test.ts); here it's only seen in its place.
vi.mock('./auth/start', () => ({ startSiteAuth: vi.fn() }));
// The stores' start is start-stores.ts's (its tests: start-up.test.tsx and the stores' own); here it's only seen in its place.
vi.mock('./start-stores', () => ({ startStores: vi.fn(), startPage: vi.fn() }));

const page: ToolManifest['routes'][number]['component'] = () => Promise.resolve({ default: () => null });

function site(tools: Partial<ToolManifest>[] = [{}], rest: Partial<SiteConfig> = {}): SiteConfig {
  return {
    name: 'Test site',
    description: 'A site for the tests.',
    home: '/t0',
    nav: [],
    tools: tools.map((t, i) => ({
      id: `t${i}`,
      title: `T${i}`,
      description: `Tool ${i}.`,
      status: 'stable',
      routes: [{ path: `/t${i}`, component: page }],
      ...t,
    })),
    ...rest,
  };
}

async function fresh() {
  vi.resetModules();
  const siteModule = await import('./site');
  const flags = await import('./flags/index');
  const platform = await import('./platform');
  const auth = await import('./auth/start');
  const stores = await import('./start-stores');
  const settings = await import('./settings/settings');
  return { ...siteModule, flags, platform, auth, stores, settings };
}

type Globals = { window?: unknown; localStorage?: unknown };
const g = globalThis as Globals;
beforeEach(() => {
  vi.clearAllMocks();
});
afterEach(() => {
  delete g.window;
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, writable: true, value: undefined });
  delete g.localStorage;
  vi.restoreAllMocks();
});

describe('installSite', () => {
  it('installs once: the same site again gives the same registry, another one throws', async () => {
    const { installSite, installedSite, installedRegistry } = await fresh();
    expect(() => installedSite()).toThrow('@tpg-kit/shell: no site is installed yet (installSite, which ShellApp calls).');
    expect(() => installedRegistry()).toThrow('no site is installed yet');
    const a = site();
    const registry = installSite(a);
    expect(installSite(a)).toBe(registry);
    expect(installedSite()).toBe(a);
    expect(installedRegistry()).toBe(registry);
    expect(() => installSite(site())).toThrow('@tpg-kit/shell: a site is already installed ("Test site"); a page installs one site, once.');
  });

  it("gives the site's origin, and the short links' origin, which defaults to it (D60)", async () => {
    const one = await fresh();
    expect(() => one.siteOrigin()).toThrow('no site is installed yet');
    expect(() => one.shortLinkOrigin()).toThrow('no site is installed yet');
    one.installSite(site());
    expect([one.siteOrigin(), one.shortLinkOrigin()]).toEqual([null, null]);
    const two = await fresh();
    two.installSite(site([{}], { origin: 'https://site.example.invalid' }));
    expect([two.siteOrigin(), two.shortLinkOrigin()]).toEqual(['https://site.example.invalid', 'https://site.example.invalid']);
    const three = await fresh();
    three.installSite(site([{}], { origin: 'https://site.example.invalid', shortLinks: { origin: 'https://s.example.invalid' } }));
    expect([three.siteOrigin(), three.shortLinkOrigin()]).toEqual(['https://site.example.invalid', 'https://s.example.invalid']);
  });

  it('installs nothing from a site with a broken manifest', async () => {
    const { installSite, installedSite, platform } = await fresh();
    expect(() => installSite(site([{}, { id: 't0' }]))).toThrow(/tool id "t0" is declared by 2 tools/);
    expect(() => installedSite()).toThrow();
    expect(platform.installPlatform).not.toHaveBeenCalled();
  });

  it("installs the platform, with the settings store's plain readers, once", async () => {
    const { installSite, platform, settings } = await fresh();
    const s = site();
    installSite(s);
    installSite(s);
    expect(platform.installPlatform).toHaveBeenCalledTimes(1);
    expect(platform.installPlatform).toHaveBeenCalledWith(s, { computeBackend: settings.computeBackendNow, geocodingSource: settings.geocodingSourceNow });
  });

  it("starts the flags over the shell's and the tools' declarations: the URL wins and is stored", async () => {
    const store = new Map<string, string>([['tpg_flags', '{"fairDraw":false,"gone":true}']]);
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      writable: true,
      value: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => void store.set(k, v),
        removeItem: (k: string) => void store.delete(k),
      },
    });
    g.window = { location: { search: '?flags=analysisLinks' } };
    const { installSite, flags } = await fresh();
    installSite(site([{ flags: [{ id: 'fairDraw', default: true, note: 'A tool flag, on by default.' }] }]));
    expect(flags.FLAGS).toEqual({ analysisLinks: false, fairDraw: true });
    expect(flags.flagSnapshot()).toEqual({ analysisLinks: true, fairDraw: true });
    expect(store.get('tpg_flags')).toBe('{"analysisLinks":true}');
  });

  it('starts the flags from storage without a ?flags= in the URL', async () => {
    const store = new Map<string, string>([['tpg_flags', '{"fairDraw":false,"gone":true}']]);
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      writable: true,
      value: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => void store.set(k, v),
        removeItem: (k: string) => void store.delete(k),
      },
    });
    g.window = { location: { search: '' } };
    const { installSite, flags } = await fresh();
    installSite(site([{ flags: [{ id: 'fairDraw', default: true, note: 'A tool flag, on by default.' }] }]));
    expect(flags.flagSnapshot()).toEqual({ analysisLinks: false, fairDraw: false });
    expect(store.get('tpg_flags')).toBe('{"fairDraw":false,"gone":true}');
  });

  it('starts the sign-in once, with the site, after the platform and before the tools', async () => {
    const { installSite, platform, auth } = await fresh();
    const order: string[] = [];
    vi.mocked(platform.installPlatform).mockImplementation(() => void order.push('platform'));
    vi.mocked(auth.startSiteAuth).mockImplementation(() => {
      order.push('auth');
      return { api: {} as never, mock: null };
    });
    const s = site([{ start: () => void order.push('t0') }]);
    installSite(s);
    installSite(s);
    expect(order).toEqual(['platform', 'auth', 't0']);
    expect(auth.startSiteAuth).toHaveBeenCalledTimes(1);
    expect(auth.startSiteAuth).toHaveBeenCalledWith(s);
  });

  it("starts the other stores once, with the site, after the sign-in and before the tools (the page's start waits for the frame)", async () => {
    const { installSite, platform, auth, stores } = await fresh();
    const order: string[] = [];
    vi.mocked(platform.installPlatform).mockImplementation(() => void order.push('platform'));
    vi.mocked(auth.startSiteAuth).mockImplementation(() => {
      order.push('auth');
      return { api: {} as never, mock: null };
    });
    vi.mocked(stores.startStores).mockImplementation(() => void order.push('stores'));
    const s = site([{ start: () => void order.push('t0') }]);
    installSite(s);
    installSite(s);
    expect(order).toEqual(['platform', 'auth', 'stores', 't0']);
    expect(stores.startStores).toHaveBeenCalledTimes(1);
    expect(stores.startStores).toHaveBeenCalledWith(s);
    expect(stores.startPage).not.toHaveBeenCalled();
  });

  it('starts no store for a site with a broken manifest', async () => {
    const { installSite, stores } = await fresh();
    expect(() => installSite(site([{}, { id: 't0' }]))).toThrow();
    expect(stores.startStores).not.toHaveBeenCalled();
  });

  it('starts no sign-in for a site with a broken manifest', async () => {
    const { installSite, auth } = await fresh();
    expect(() => installSite(site([{}, { id: 't0' }]))).toThrow();
    expect(auth.startSiteAuth).not.toHaveBeenCalled();
  });

  it("runs every tool's start() in tool order, after the platform, and logs a failure without stopping the rest", async () => {
    const { installSite, platform } = await fresh();
    const order: string[] = [];
    vi.mocked(platform.installPlatform).mockImplementation(() => void order.push('platform'));
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const boom = new Error('boom');
    const late = new Error('late');
    installSite(
      site([
        { start: () => void order.push('t0') },
        {
          start: () => {
            order.push('t1');
            throw boom;
          },
        },
        {
          start: () => {
            order.push('t2');
            return Promise.reject(late);
          },
        },
        {},
        { start: async () => void order.push('t4') },
      ]),
    );
    expect(order).toEqual(['platform', 't0', 't1', 't2', 't4']);
    expect(error).toHaveBeenCalledWith('[shell] tool "t1": start() failed:', boom);
    await vi.waitFor(() => expect(error).toHaveBeenCalledWith('[shell] tool "t2": start() failed:', late));
    expect(error).toHaveBeenCalledTimes(2);
  });
});
