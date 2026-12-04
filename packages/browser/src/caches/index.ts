// @tpg-kit/browser/caches: the Games API cache and the leaderboard's field-strength cache, both in
// IndexedDB.
//
// Importing it tidies the Games cache on load (where `window` exists): it
// frees the old `tpg_games_cache_*` localStorage keys and drops expired entries.

export { TTL, cached, clearGamesCache, invalidate, reclaimGamesCacheSpace } from './games-cache';
export { COOLDOWN_MS, readField, writeField, type CachedField } from './field-cache';
