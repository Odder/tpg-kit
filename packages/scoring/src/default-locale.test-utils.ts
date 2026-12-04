// Pins the default locale of the locale-sensitive calls the package makes without naming a
// locale, so an expectation never follows the machine it runs on:
//
// - Number#toLocaleString: rounds.ts's distLabel (a gauntlet recap's closest hit under 1 km).
//   Under a default with other digits (ar-EG: ٩٩٩) the recaps, and so the golden digests, change.
// - String#localeCompare: formats.ts's group standings, which break a tie by name.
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
