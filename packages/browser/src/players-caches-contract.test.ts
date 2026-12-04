// The stored-format contract of ./players and ./caches (players-caches-contract.test-utils.ts) on
// @tpg-kit/browser's modules. These literals are what the site has stored all along.
import { vi } from 'vitest';
import { playersCachesContract } from './players-caches-contract.test-utils';

playersCachesContract({
  async trackerStore() {
    vi.resetModules();
    return import('./players/tracker-store');
  },
  async localFolder() {
    vi.resetModules();
    const m = await import('./players/local-folder');
    return { ...m, status: m.localFolderStatus.get, name: m.localFolderName.get };
  },
  async games() {
    vi.resetModules();
    return import('./caches/games-cache');
  },
  async field() {
    vi.resetModules();
    return import('./caches/field-cache');
  },
  async overrides() {
    vi.resetModules();
    return import('./players/overrides');
  },
});
