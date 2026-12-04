// What the publishing cases (publishing.cases.test-utils.ts) and the bot store's board cases
// (stores/bot.cases.test-utils.ts) give the pages from the site besides the frame's (frame.site.test-utils.ts):
// the tests mock @tpg-kit/import's location identifier with it.
//
// - The location identifier: a made-up place for every coordinate it's asked about ("Place 45.00, 10.00"),
//   keyed as the real one keys its answers, so a published board's rounds carry a label (the snapshot's
//   locateTarget), where the frame's stand-in knows no places.
//
// It imports nothing at run time, as frame.site.test-utils.ts says why.

/** Each coordinate's made-up place, keyed by its coordinate to four places (the real identifier's keys). */
export async function identifyLocationsBatch(coords: { lat: number; lng: number }[]): Promise<Map<string, { formatted: string }>> {
  const out = new Map<string, { formatted: string }>();
  for (const { lat, lng } of coords) out.set(`${lat.toFixed(4)},${lng.toFixed(4)}`, { formatted: `Place ${lat.toFixed(2)}, ${lng.toFixed(2)}` });
  return out;
}

export const preloadBoundaries = (): void => {};
