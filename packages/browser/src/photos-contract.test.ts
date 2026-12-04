// The stored-format contract of ./photos (photos-contract.test-utils.ts) on @tpg-kit/browser's
// modules. These literals are what the site has stored all along.
import { vi } from 'vitest';
import { photosContract } from './photos-contract.test-utils';

photosContract({
  async lens() {
    vi.resetModules();
    return import('./photos/lens-profile');
  },
  async camera() {
    vi.resetModules();
    return import('./photos/camera-profiles');
  },
});
