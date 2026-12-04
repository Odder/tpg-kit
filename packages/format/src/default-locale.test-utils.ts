// Pins the default locale of the locale-sensitive calls the package makes without naming a
// locale, so an expectation never follows the machine it runs on (no locale-dependent
// formatting in expectations). A copy of @tpg-kit/scoring's helper.
//
// - Number#toLocaleString: leaderboard-formatters.ts's game, sample and gauntlet counts, and
//   @tpg-kit/geo's formatDistance from 100 up (smart precision). Under a default with other
//   digits (ar-EG: ٩٩٩) or other separators (de-DE: 12.345) those lines, and so the golden
//   digests, change.
// - String#localeCompare: nothing in this package calls it; it's pinned as scoring pins it.
//
// The default becomes en-US. A locale the caller names passes through, and so does everything
// else. Call it before the code runs and call what it returns afterwards.

import { vi } from 'vitest';

export const PINNED_LOCALE = 'en-US';

export function pinDefaultLocale(): () => void {
  const realToLocaleString = Number.prototype.toLocaleString;
  const localeCompare = String.prototype.localeCompare;
  const numbers = vi.spyOn(Number.prototype, 'toLocaleString').mockImplementation(function (
    this: number,
    locales?: Intl.LocalesArgument,
    options?: Intl.NumberFormatOptions,
  ) {
    return realToLocaleString.call(this, locales ?? PINNED_LOCALE, options);
  });
  const strings = vi.spyOn(String.prototype, 'localeCompare').mockImplementation(function (
    this: string,
    that: string,
    locales?: Intl.LocalesArgument,
    options?: Intl.CollatorOptions,
  ) {
    return localeCompare.call(this, that, locales ?? PINNED_LOCALE, options);
  });
  return () => {
    numbers.mockRestore();
    strings.mockRestore();
  };
}
