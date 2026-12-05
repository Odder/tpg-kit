// The flags' reactive state: a signal and three functions, over the registry of the flags the site
// declares (./registry.ts).
//
// The overrides are resolved by
// `startFlags(definitions)`, which the site install runs once before the first render: the URL wins
// over what's stored, and is then stored itself, so it sticks while you click around. Before that
// (or with nothing declared) every flag reads its shipped value, and an undeclared one reads off.
// The names are plain strings here; the entry (./index.ts) types them as FlagName.

import { createSignal, flush } from 'solid-js';
import type { FlagDefinition } from '../types';
import { createFlagRegistry, type FlagRegistryApi, type FlagStorage, type Overrides } from './registry';

// Looked up when it's used, inside readStored's and persist's try.
const storage = (): FlagStorage => localStorage;

let registry: FlagRegistryApi = createFlagRegistry([]);

/** Every declared flag's shipped value, by name. Set by the site install. */
export let FLAGS: Readonly<Record<string, boolean>> = registry.FLAGS;

const [overrides, setOverrides] = createSignal<Overrides>({});

/** Start-up: the site install runs it once, with no owner (a component's body may not write a signal). */
export function startFlags(definitions: readonly FlagDefinition[]): void {
  registry = createFlagRegistry(definitions);
  FLAGS = registry.FLAGS;
  // Resolved once per page load: the URL wins over what's stored (and is then
  // stored itself, so it sticks while you click around).
  const fromUrl = typeof window === 'undefined' ? null : registry.parseFlagOverrides(new URLSearchParams(window.location.search).get('flags'));
  setOverrides(fromUrl ?? registry.readStored(storage));
  if (fromUrl) registry.persist(storage, fromUrl);
  // The overrides are the flags' first values, not a change: flushed, so the rest of the install
  // and the first render read them.
  flush();
}

/**
 * Parse a `?flags=` value over the declared flags: "a,-b" → `{ a: true, b: false }`. Empty clears
 * every override; missing (null) leaves the stored ones alone, so it's returned as null.
 */
export function parseFlagOverrides(value: string | null): Overrides | null {
  return registry.parseFlagOverrides(value);
}

/** Is this feature on? Reactive — safe to read inside components and memos. */
export function flagEnabled(name: string): boolean {
  return overrides()[name] ?? FLAGS[name] ?? false;
}

/** Flip a flag for this browser; `null` restores the shipped default. */
export function setFlagOverride(name: string, on: boolean | null): void {
  // From the setter's own value, which has every write so far: overrides() shows one only at the
  // next flush, so two flips in one tick would lose the first.
  let next: Overrides = {};
  setOverrides((before) => {
    next = { ...before };
    if (on === null) delete next[name];
    else next[name] = on;
    return next;
  });
  registry.persist(storage, next);
}

/** Every flag with its effective value — for debugging and bug reports. */
export function flagSnapshot(): Record<string, boolean> {
  const out: Record<string, boolean> = {};
  for (const name of Object.keys(FLAGS)) out[name] = flagEnabled(name);
  return out;
}
