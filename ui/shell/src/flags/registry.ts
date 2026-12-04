// The flags' registry and parsing, framework-free (no Solid). The reactive part (flagEnabled,
// setFlagOverride, flagSnapshot) is ./index.ts, the `@tpg-kit/shell/flags` entry.
//
// The list is built from the definitions a site's tools (and the shell) declare:
// `createFlagRegistry(definitions)` gives FLAGS (each flag's shipped value), parseFlagOverrides,
// readStored and persist over that list. readStored and persist call `getStorage()` inside their try.
//
// Any flag can be flipped for one browser, without a rebuild, through the URL:
//
//   ?flags=fairDraw      turn it on
//   ?flags=-fairDraw     turn it off
//   ?flags=a,-b          several at once
//   ?flags=              clear every override (back to the shipped defaults)
//
// The override is remembered (localStorage `tpg_flags`) so it survives SPA navigation and reloads.
// Unknown names are ignored, so a typo can never leave a mystery override behind.

import type { FlagDefinition } from '../types';

/** Per-browser overrides (see the header). Listed in the Storage tab's "Settings & appearance". */
export const OVERRIDE_KEY = 'tpg_flags';

/** Flag name → on or off, for the flags that have an override. */
export type Overrides = Partial<Record<string, boolean>>;

/** What readStored and persist use of `localStorage`. */
export interface FlagStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface FlagRegistryApi {
  /** Every declared flag's shipped value, by name, in declaration order. */
  readonly FLAGS: Readonly<Record<string, boolean>>;
  /**
   * Parse a `?flags=` value: "a,-b" → `{ a: true, b: false }`. An empty value
   * means "clear every override"; a missing param (null) means "leave the stored
   * overrides alone" — the difference matters, so it's returned as null.
   */
  parseFlagOverrides(value: string | null): Overrides | null;
  /** The stored overrides, keeping only declared flags with boolean values; `{}` without storage. */
  readStored(getStorage: () => FlagStorage): Overrides;
  /** Store the overrides (none: remove the key). Fails silently. */
  persist(getStorage: () => FlagStorage, overrides: Overrides): void;
}

/** The registry over these definitions, in their order. Every value is a plain object. */
export function createFlagRegistry(definitions: readonly FlagDefinition[]): FlagRegistryApi {
  const FLAGS: Record<string, boolean> = {};
  for (const d of definitions) FLAGS[d.id] = d.default;

  function parseFlagOverrides(value: string | null): Overrides | null {
    if (value == null) return null;
    const out: Overrides = {};
    for (const raw of value.split(',')) {
      const token = raw.trim();
      if (!token) continue;
      const on = !token.startsWith('-');
      const name = (on ? token : token.slice(1)).trim();
      if (name in FLAGS) out[name] = on;
    }
    return out;
  }

  function readStored(getStorage: () => FlagStorage): Overrides {
    try {
      const raw = getStorage().getItem(OVERRIDE_KEY);
      const parsed: unknown = raw ? JSON.parse(raw) : null;
      const out: Overrides = {};
      if (parsed && typeof parsed === 'object') {
        for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
          if (k in FLAGS && typeof v === 'boolean') out[k] = v;
        }
      }
      return out;
    } catch {
      // No storage (SSR, tests, blocked cookies) → shipped defaults.
      return {};
    }
  }

  function persist(getStorage: () => FlagStorage, overrides: Overrides): void {
    try {
      if (Object.keys(overrides).length > 0) {
        getStorage().setItem(OVERRIDE_KEY, JSON.stringify(overrides));
      } else {
        getStorage().removeItem(OVERRIDE_KEY);
      }
    } catch {}
  }

  return { FLAGS, parseFlagOverrides, readStored, persist };
}
