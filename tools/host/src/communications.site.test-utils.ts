// What the Communications cases (communications.cases.test-utils.ts) give the pages from the settings:
// communications.equivalence.test.tsx mocks the shell's settings with these.
//
// - The land check: the store cases' coastline (north of the equator is land).
// - The distance unit: km, the settings' default, unless the case being played asks for another
//   (`caseUnit`), so the announcements and the export format render in it (D60: the unit is an option
//   @tpg-kit/format takes).
//
// It imports nothing at run time, as frame.site.test-utils.ts says why: the tests' vi.mock factories load
// it while the shell's settings are still loading. The case's unit is read off globalThis.

import type { DistanceUnit } from '@tpg-kit/geo';

const KEY = '__tpgCommsCaseUnit';

export const isPointOnLand = (lat: number, _lng: number): boolean => lat >= 0;

/** The settings' distance unit: the case's, else the default (km). */
export const distanceUnit = (): DistanceUnit => ((globalThis as Record<string, unknown>)[KEY] as DistanceUnit | undefined) ?? 'km';

/** The unit the case being played renders distances in (undefined: the default). */
export function setCaseUnit(unit: DistanceUnit | undefined): void {
  const g = globalThis as Record<string, unknown>;
  if (unit === undefined) delete g[KEY];
  else g[KEY] = unit;
}
