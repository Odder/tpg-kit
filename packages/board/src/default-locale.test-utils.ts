// Pins the default locale of the locale-sensitive calls the package makes without naming a
// locale, so an expectation never follows the machine it runs on (no
// locale-dependent formatting in expectations):
//
// - Number#toLocaleString: rounds.ts's distLabel (a gauntlet recap's closest hit under 1 km),
//   and games/format.ts's formatPoints. Under a default with other digits (ar-EG: ٩٩٩) or other
//   separators (de-DE: 24.500) the recaps and the points, and so the golden digests, change.
// - String#localeCompare: formats.ts's group standings, season/derive.ts's elimination race and
//   season/tables.ts's grid and records, which break a tie by name.
// - Date#toLocaleDateString: season/derive.ts's fmtDay and games/format.ts's formatRoundDate
//   ("Mar 1" under en-US, "1 Mar" under en-GB). They print in the time zone too, so a test that
//   reads them also pins TZ.
//
// The default becomes en-US. A locale the caller names passes through, and so does everything
// else. Call it before the code runs and call what it returns afterwards.

import { vi } from 'vitest';

export const PINNED_LOCALE = 'en-US';

export function pinDefaultLocale(): () => void {
  const realToLocaleString = Number.prototype.toLocaleString;
  const localeCompare = String.prototype.localeCompare;
  const toLocaleDateString = Date.prototype.toLocaleDateString;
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
  const dates = vi.spyOn(Date.prototype, 'toLocaleDateString').mockImplementation(function (
    this: Date,
    locales?: Intl.LocalesArgument,
    options?: Intl.DateTimeFormatOptions,
  ) {
    return toLocaleDateString.call(this, locales ?? PINNED_LOCALE, options);
  });
  return () => {
    numbers.mockRestore();
    strings.mockRestore();
    dates.mockRestore();
  };
}
