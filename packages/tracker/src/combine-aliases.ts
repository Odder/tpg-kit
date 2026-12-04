// Fold the redacted Discord alias map into the tracker's alias grouping.
//
// The tracker groups a person's handles by string similarity (digit variants,
// typos, decorations). It can't know that two *dissimilar* handles are the same
// person — e.g. ".player-e" and "player-d". The Discord alias map does (both are
// aliases of one canonical Discord user), so we union the tracker handles that
// share a Discord canonical into one group. Used only by the data-load source
// (search/dedup/point-merge), NOT the user-editable tracker alias map.

import { normalizeHandle } from './normalize';
import type { AliasMap } from './types';

/** Minimal shape we need from the Discord alias index (see lib/aliases/build). */
interface DiscordAliases {
  /** Discord handle -> the in-game names they appear as. */
  handleToAliases: Map<string, string[]>;
}

/**
 * Combine the tracker's alias map with Discord-derived groupings.
 *
 * @param trackerAliases  the tracker's own canonical→aliases map (handles)
 * @param trackerHandles  every handle present in the index (so we only union real ones)
 * @param discord         the redacted Discord alias index
 * @param countOf         a handle's guess count, to pick each group's canonical
 * @returns a new AliasMap (canonical handle → alias handles) with the Discord
 *          merges applied; single-member groups are omitted, like the input.
 */
export function combineWithDiscord(
  trackerAliases: AliasMap,
  trackerHandles: Set<string>,
  discord: DiscordAliases,
  countOf: (handle: string) => number,
): AliasMap {
  const parent = new Map<string, string>();
  const add = (x: string) => {
    if (!parent.has(x)) parent.set(x, x);
  };
  const find = (x: string): string => {
    let root = x;
    for (let p = parent.get(root); p !== undefined && p !== root; p = parent.get(root)) root = p;
    for (let cur = x, p = parent.get(cur); p !== undefined && p !== root; cur = p, p = parent.get(cur)) parent.set(cur, root);
    return root;
  };
  const union = (a: string, b: string) => {
    add(a);
    add(b);
    const ra = find(a),
      rb = find(b);
    if (ra !== rb) parent.set(ra, rb);
  };

  // 1. Preserve the tracker's own groups.
  for (const [canonical, aliases] of Object.entries(trackerAliases || {})) {
    add(canonical);
    for (const a of aliases) union(canonical, a);
  }

  // 2. Union tracker handles that are aliases of the same Discord person.
  for (const [handle, aliases] of discord.handleToAliases) {
    const members: string[] = [];
    for (const name of [handle, ...aliases]) {
      const h = normalizeHandle(name);
      if (trackerHandles.has(h)) members.push(h);
    }
    for (let i = 1; i < members.length; i++) union(members[0], members[i]);
  }

  // 3. Emit one entry per multi-member component, canonical = most guesses.
  const comps = new Map<string, string[]>();
  for (const h of parent.keys()) {
    const root = find(h);
    const list = comps.get(root);
    if (list) list.push(h);
    else comps.set(root, [h]);
  }
  const out: AliasMap = {};
  for (const members of comps.values()) {
    if (members.length < 2) continue;
    const canonical = members.reduce((best, m) => {
      const cb = countOf(best),
        cm = countOf(m);
      return cm > cb || (cm === cb && m < best) ? m : best;
    }, members[0]);
    out[canonical] = members.filter((m) => m !== canonical).sort();
  }
  return out;
}
