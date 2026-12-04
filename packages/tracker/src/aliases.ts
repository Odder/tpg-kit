// Pure helpers for editing the alias map ({ canonical: [aliases] }). All return
// a new map; callers persist the result.

import type { AliasMap } from './types';

/** Merge `alias` into `canonical`'s group, folding in any existing group. */
export function addAlias(map: AliasMap, canonical: string, alias: string): AliasMap {
  if (!canonical || !alias || canonical === alias) return map;
  const next: AliasMap = { ...map };

  // If `alias` was itself a canonical with its own members, absorb them.
  const absorbed = next[alias] ?? [];
  delete next[alias];

  const existing = new Set(next[canonical] ?? []);
  existing.add(alias);
  for (const a of absorbed) if (a !== canonical) existing.add(a);

  next[canonical] = [...existing];
  return next;
}

/** Remove a single alias from a canonical's group. */
export function removeAlias(map: AliasMap, canonical: string, alias: string): AliasMap {
  const group = map[canonical];
  if (!group) return map;
  const next: AliasMap = { ...map };
  const remaining = group.filter((a) => a !== alias);
  if (remaining.length) next[canonical] = remaining;
  else delete next[canonical];
  return next;
}

/** Drop an entire alias group. */
export function removeGroup(map: AliasMap, canonical: string): AliasMap {
  if (!(canonical in map)) return map;
  const next = { ...map };
  delete next[canonical];
  return next;
}
