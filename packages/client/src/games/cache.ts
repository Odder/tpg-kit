// The Games cache, as the client uses it: the shape of @tpg-kit/browser/caches' Games cache
// (`cached`, `invalidate`, `TTL`), typed here because an adapter never imports another adapter
// (D39). The site passes that module in. Its TTLs are the one definition (browser's
// games-cache.ts); the KEYS are built here (games/api.ts, games/sheets.ts). They're kept in
// IndexedDB between visits, so they stay as they are.

export interface GamesCache {
  /** The value for `key`, or run `loader` and keep its result for `ttlMs`. */
  cached<T>(key: string, ttlMs: number, loader: () => Promise<T>): Promise<T>;
  /** Drop an entry (to force-refresh an ongoing round). */
  invalidate(key: string): void;
  /** How long each kind of read stays fresh, in ms. */
  readonly TTL: { readonly long: number; readonly permanent: number; readonly live: number };
}

/** No cache: every read goes out and nothing is kept, so there's no time to keep it for. */
export const NO_GAMES_CACHE: GamesCache = {
  cached: (_key, _ttlMs, loader) => loader(),
  invalidate: () => {},
  TTL: { long: 0, permanent: 0, live: 0 },
};
