// Makes a tag the default locale for the locale-sensitive calls this package's draws make without
// naming one, so a test can draw as a machine with that default would (Node on Windows ignores
// LANG). Copied from @tpg-kit/fairdraw's default-locale.test-utils.ts (forceDefaultLocale):
// there's no cross-package test import.
//
// - String#localeCompare: loadNaturalEarthAreas('by-name') sorts the Natural Earth countries by
//   name, the order tpg-gen.v1–v4 draw in.
// - Intl.Collator (with or without new), and Number#toLocaleString, for completeness.
//
// A locale the caller names passes through, and so does everything else. Call it before the code
// runs (re-import the module, so its cached list is sorted afresh) and call what it returns afterwards.

import { vi } from 'vitest';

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
