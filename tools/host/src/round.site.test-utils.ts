// What the round's cases (round.cases.test-utils.ts) give the pages from the site and the settings:
// round.equivalence.test.tsx mocks the shell's settings, tracker and location identifier with these.
//
// - The settings: the land check is the store cases' coastline (north of the equator is land), the unit
//   km; the map theme the three sizes and the colour HostMap reads; distances written one fixed way.
//   The settings themselves have goldens of their own (ui/shell).
// - The trackers sheet: a made-up sheet (the site's default is configuration).
// - The location identifier: nothing to warm, and no place known, so every target reads "Ocean".
//
// It imports nothing at run time: the tests' vi.mock factories load it while the packages they mock are
// still loading (frame.site.test-utils.ts says why).

export const isPointOnLand = (lat: number, _lng: number): boolean => lat >= 0;
export const distanceUnit = (): 'km' => 'km';
export const mapTheme = () => ({ pointSize: 6, targetSize: 12, targetColor: '#ef4444' });
export function formatDistance(km: number): string {
  if (!Number.isFinite(km)) return '—';
  return km < 10 ? `${km.toFixed(2)} km` : km < 100 ? `${km.toFixed(1)} km` : `${Math.round(km)} km`;
}

export const TRACKER_SHEET = 'https://docs.google.com/spreadsheets/d/synthetic-trackers/edit';
export const trackerSheetUrl = (): string => TRACKER_SHEET;

export const preloadBoundaries = (): void => {};
export const identifyLocationsBatch = async (): Promise<Map<string, { formatted: string }>> => new Map();
