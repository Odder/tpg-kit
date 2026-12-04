// The Maps loader with its key installed through setGoogleMapsKey (D31), run through the suite in
// google-maps.test-utils.ts.
import { vi } from 'vitest';
import { googleMapsSuite } from './google-maps.test-utils';

googleMapsSuite(async (key) => {
  vi.resetModules();
  const m = await import('./google-maps');
  m.setGoogleMapsKey(key);
  return m;
});
