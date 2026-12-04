// Pins the default locale of the locale-sensitive calls a draw makes without naming a locale,
// so an expectation never follows the machine it runs on (no locale-dependent formatting in
// expectations). The same helper as @tpg-kit/scoring's
// default-locale.test-utils.ts, copied: there's no cross-package test import.
//
// - String#localeCompare: @tpg-kit/targets' loadNaturalEarthAreas sorts the Natural Earth
//   countries by name for tpg-gen.v1–v4 contracts, and that order feeds the draw's region pick.
//   Under a cs or lt default it differs (README, "Known limits"), and so would the drawn
//   targets. v5 keeps the file's order and sorts nothing.
// - Number#toLocaleString: describe.ts's km() ("500 km"). Under a default with other digits
//   (ar-EG) the descriptions, and so their digests, change.
//
// The default becomes en-US. A locale the caller names passes through, and so does everything
// else. Call it before the code runs and call what it returns afterwards.
//
// forceDefaultLocale(tag) makes any tag the default for those two calls and for Intl.Collator
// (with or without new), so locale.test.ts can draw as a machine with that default would.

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

export function forceDefaultLocale(tag: string): () => void {
  const realToLocaleString = Number.prototype.toLocaleString;
  const realLocaleCompare = String.prototype.localeCompare;
  const RealCollator = Intl.Collator;
  const numbers = vi.spyOn(Number.prototype, 'toLocaleString').mockImplementation(function (
    this: number,
    locales?: Intl.LocalesArgument,
    options?: Intl.NumberFormatOptions,
  ) {
    return realToLocaleString.call(this, locales ?? tag, options);
  });
  const strings = vi.spyOn(String.prototype, 'localeCompare').mockImplementation(function (
    this: string,
    that: string,
    locales?: Intl.LocalesArgument,
    options?: Intl.CollatorOptions,
  ) {
    return realLocaleCompare.call(this, that, locales ?? tag, options);
  });
  function Forced(locales?: Intl.LocalesArgument, options?: Intl.CollatorOptions): Intl.Collator {
    return new RealCollator(locales ?? tag, options);
  }
  Forced.prototype = RealCollator.prototype;
  Forced.supportedLocalesOf = RealCollator.supportedLocalesOf;
  Intl.Collator = Forced as unknown as typeof Intl.Collator;
  return () => {
    numbers.mockRestore();
    strings.mockRestore();
    Intl.Collator = RealCollator;
  };
}
