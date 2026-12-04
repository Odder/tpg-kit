// Workbox's modules as the service worker's tests see them: every export src/sw.ts uses, from
// workbox-precaching, -routing, -strategies, -core, -expiration and -cacheable-response, as stand-ins
// that write down what the worker asks for. sw.equivalence.test.ts mocks the six packages with this
// file, so the worker is read as its golden was: its routes in order, each one's strategy, cache and
// plugins, and what it does at start-up.

/** What a strategy or a plugin was made with, as plain data. */
export type Described = Record<string, unknown>;

export interface RegisteredRoute {
  /** The match callback, or the precache's. */
  capture: (options: { url: URL; request: Request; sameOrigin: boolean }) => unknown;
  handler: { describe(): Described };
  method: string;
}

/** Everything the worker asked of Workbox since the last reset. */
export interface WorkboxWorld {
  routes: RegisteredRoute[];
  calls: string[];
  /** precacheAndRoute's list. */
  precached: unknown[];
  /** What matchPrecache answers (a test sets it): a response, nothing, or a throw. */
  matchPrecache: (url: string) => Promise<Response | undefined>;
  matchPrecacheCalls: string[];
}

// On globalThis, so a module reset (a test loading the worker afresh) keeps one record.
const holder = globalThis as { __workboxWorld?: WorkboxWorld };
holder.__workboxWorld ??= { routes: [], calls: [], precached: [], matchPrecache: async () => undefined, matchPrecacheCalls: [] };
const world: WorkboxWorld = holder.__workboxWorld;

/** The record, for the tests. */
export function workboxWorld(): WorkboxWorld {
  return world;
}

/** A fresh record, before a worker is loaded. */
export function resetWorkbox(): void {
  world.routes = [];
  world.calls = [];
  world.precached = [];
  world.matchPrecache = async () => undefined;
  world.matchPrecacheCalls = [];
}

const describePlugins = (plugins: unknown) => (Array.isArray(plugins) ? plugins.map((p) => (p as { describe(): Described }).describe()) : plugins);

class Strategy {
  readonly #name: string;
  readonly #options: Record<string, unknown>;
  constructor(name: string, options: Record<string, unknown> = {}) {
    this.#name = name;
    this.#options = options;
  }
  describe(): Described {
    const { plugins, ...rest } = this.#options;
    return { strategy: this.#name, ...rest, ...(plugins === undefined ? {} : { plugins: describePlugins(plugins) }) };
  }
}

// ─── workbox-strategies ───
export class NetworkFirst extends Strategy {
  constructor(options?: Record<string, unknown>) {
    super('NetworkFirst', options);
  }
}
export class CacheFirst extends Strategy {
  constructor(options?: Record<string, unknown>) {
    super('CacheFirst', options);
  }
}
export class StaleWhileRevalidate extends Strategy {
  constructor(options?: Record<string, unknown>) {
    super('StaleWhileRevalidate', options);
  }
}

// ─── workbox-expiration, workbox-cacheable-response ───
export class ExpirationPlugin {
  readonly #options: Record<string, unknown>;
  constructor(options: Record<string, unknown> = {}) {
    this.#options = options;
  }
  describe(): Described {
    return { plugin: 'ExpirationPlugin', ...this.#options };
  }
}
export class CacheableResponsePlugin {
  readonly #options: Record<string, unknown>;
  constructor(options: Record<string, unknown> = {}) {
    this.#options = options;
  }
  describe(): Described {
    return { plugin: 'CacheableResponsePlugin', ...this.#options };
  }
}

// ─── workbox-routing ───
/** registerRoute(capture, handler, method): as Workbox, a route matches GET unless told otherwise. */
export function registerRoute(capture: RegisteredRoute['capture'], handler: RegisteredRoute['handler'], method = 'GET'): void {
  world.calls.push('registerRoute');
  world.routes.push({ capture, handler, method });
}

// ─── workbox-core ───
export function clientsClaim(): void {
  world.calls.push('clientsClaim');
}

// ─── workbox-precaching ───
/** The precache's route: a same-origin URL whose path is on the list (`/` for `/index.html`), as Workbox's. */
export function precacheAndRoute(entries: unknown[]): void {
  world.calls.push('precacheAndRoute');
  world.precached = entries;
  const paths = new Set(entries.map((e) => `/${String(typeof e === 'string' ? e : (e as { url: string }).url).replace(/^\//, '')}`));
  world.routes.push({
    capture: ({ url, sameOrigin }) => sameOrigin && (paths.has(url.pathname) || (url.pathname.endsWith('/') && paths.has(`${url.pathname}index.html`))),
    handler: { describe: () => ({ strategy: 'precache' }) },
    method: 'GET',
  });
}
export function cleanupOutdatedCaches(): void {
  world.calls.push('cleanupOutdatedCaches');
}
export function matchPrecache(url: string): Promise<Response | undefined> {
  world.matchPrecacheCalls.push(url);
  return world.matchPrecache(url);
}
