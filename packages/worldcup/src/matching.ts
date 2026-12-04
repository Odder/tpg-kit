// Resolve World Cup roster names against the player data source (tracker or
// local folder). Auto-matching is fuzzy — Discord display names rarely match
// tracker handles exactly — and every result can be manually overridden.

import type { User } from '@tpg-kit/import';
import type { PlayerMatch } from './types';

/** wcName → sourceId, or null = explicitly "no data". */
export type MatchOverrides = Record<string, string | null>;

/**
 * Fold a display name down to something comparable: lowercase, accents
 * stripped, punctuation and spacing dropped. Exported because anything trying
 * to line a Discord name up with a roster name needs to do it the same way.
 */
export function normalizePlayerName(name: string): string {
  return (
    name
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '') // fold Latin accents (Jos\u00e9 \u2192 jose)
      // Keep letters/numbers of ANY script (Cyrillic, Greek, CJK\u2026), dropping only
      // punctuation/spaces/emoji. A `[^a-z0-9]` filter would delete every non-ASCII
      // char, so a Cyrillic-only name like "\u041b\u0438\u0441\u0430" would collapse to "" and never
      // match \u2014 even though the tracker has it (Tracker Explore keeps it too).
      .replace(/[^\p{L}\p{N}]/gu, '')
  );
}

/** Name variants worth trying: full, before-parens, inside-parens. */
function nameVariants(wcName: string): string[] {
  const variants = [wcName];
  const paren = wcName.match(/^(.*?)\s*\((.*?)\)\s*$/);
  if (paren) {
    if (paren[1].trim()) variants.push(paren[1].trim());
    if (paren[2].trim()) variants.push(paren[2].trim());
  }
  return variants;
}

/**
 * The community alias map, as this module needs it.
 *
 * String similarity can never link "Lisa" to "Лиса" — the two spellings share
 * no characters. Only an identity map can, and it has to be applied to *both*
 * sides: the roster name and the tracker handle each resolve to a Discord
 * account, and two names are the same person when those agree. Expanding only
 * one side misses every case where the map knows the tracker's name but not
 * the roster's, which is most of them.
 */
export interface AliasResolver {
  /** Every name the person behind this one is known by. */
  namesFor: (name: string) => string[];
  /** Their canonical Discord handle, when the map is sure. */
  handleFor: (name: string) => string | null;
}

/**
 * Every normalized string that identifies the same person as `names` — the
 * names themselves, their other spellings, and the Discord handles behind
 * them. Two people are the same when these sets overlap.
 */
export function identityKeys(names: (string | null | undefined)[], alias?: AliasResolver): Set<string> {
  const keys = new Set<string>();
  const add = (s: string | null | undefined) => {
    if (!s) return;
    const k = normalizePlayerName(s);
    if (k) keys.add(k);
  };
  for (const name of names) {
    if (!name) continue;
    add(name);
    if (!alias) continue;
    add(alias.handleFor(name));
    // One hop only: `namesFor` already returns the whole group.
    for (const other of alias.namesFor(name)) {
      add(other);
      add(alias.handleFor(other));
    }
  }
  return keys;
}

function levenshtein(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  const prev = new Array<number>(b.length + 1);
  const cur = new Array<number>(b.length + 1);
  for (let j = 0; j <= b.length; j++) prev[j] = j;
  for (let i = 1; i <= a.length; i++) {
    cur[0] = i;
    let rowMin = i;
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (cur[j] < rowMin) rowMin = cur[j];
    }
    if (rowMin > max) return max + 1;
    for (let j = 0; j <= b.length; j++) prev[j] = cur[j];
  }
  return prev[b.length];
}

interface SourceEntry {
  user: User;
  /** Normalized name + alias forms. */
  forms: string[];
}

/**
 * Match every WC name against the user list. Manual overrides win; otherwise
 * exact normalized match → substring containment → small edit distance.
 * Users are assumed sorted by point count (the facade returns them that way),
 * so ties resolve to the player with the most data.
 */
export function matchPlayers(wcNames: string[], users: User[], overrides: MatchOverrides, alias?: AliasResolver): Map<string, PlayerMatch> {
  const entries: SourceEntry[] = users.map((user) => ({
    user,
    forms: [user.name, user.username, ...(user.aliases ?? [])]
      .filter(Boolean)
      .map(normalizePlayerName)
      .filter((f) => f.length > 0),
  }));

  const byForm = new Map<string, SourceEntry>();
  for (const entry of entries) {
    for (const form of entry.forms) {
      if (!byForm.has(form)) byForm.set(form, entry);
    }
  }

  // Every identity key any tracker player answers to, including the Discord
  // handles the alias map resolves their names to. Built once; the roster is
  // then a set of lookups rather than a scan.
  const byIdentity = new Map<string, SourceEntry>();
  if (alias) {
    for (const entry of entries) {
      const names = [entry.user.name, entry.user.username, ...(entry.user.aliases ?? [])];
      for (const key of identityKeys(names, alias)) {
        if (!byIdentity.has(key)) byIdentity.set(key, entry);
      }
    }
  }

  const result = new Map<string, PlayerMatch>();

  for (const wcName of wcNames) {
    if (wcName in overrides) {
      const sourceId = overrides[wcName];
      const user = sourceId ? users.find((u) => u.discord_id === sourceId) : undefined;
      result.set(wcName, {
        wcName,
        sourceId: user ? sourceId : null,
        displayName: user?.name ?? null,
        pointCount: user?.pointCount ?? 0,
        confidence: user ? 'manual' : 'none',
      });
      continue;
    }

    const variants = nameVariants(wcName)
      .map(normalizePlayerName)
      .filter((v) => v.length > 0);

    let found: SourceEntry | undefined;
    let confidence: PlayerMatch['confidence'] = 'none';

    // 1. Exact normalized match on any variant.
    for (const v of variants) {
      const hit = byForm.get(v);
      if (hit) {
        found = hit;
        confidence = 'exact';
        break;
      }
    }

    // 2. Same person by identity: the roster name and some tracker name both
    //    resolve to the same Discord account. The only step that can bridge two
    //    spellings with nothing in common, so it ranks alongside an exact hit.
    if (!found && alias) {
      for (const key of identityKeys(nameVariants(wcName), alias)) {
        const hit = byIdentity.get(key);
        if (hit) {
          found = hit;
          confidence = 'alias';
          break;
        }
      }
    }

    // 3. Substring containment (either direction, both sides ≥ 4 chars).
    if (!found) {
      outer: for (const v of variants) {
        if (v.length < 4) continue;
        for (const entry of entries) {
          for (const form of entry.forms) {
            if (form.length < 4) continue;
            if (form.includes(v) || v.includes(form)) {
              found = entry;
              confidence = 'fuzzy';
              break outer;
            }
          }
        }
      }
    }

    // 4. Edit distance ≤ 2 on longer names (typos, pluralization).
    if (!found) {
      let best: SourceEntry | undefined;
      let bestDist = 3;
      for (const v of variants) {
        if (v.length < 5) continue;
        for (const entry of entries) {
          for (const form of entry.forms) {
            if (form.length < 5) continue;
            const d = levenshtein(v, form, 2);
            if (d < bestDist) {
              bestDist = d;
              best = entry;
            }
          }
        }
      }
      if (best) {
        found = best;
        confidence = 'fuzzy';
      }
    }

    result.set(wcName, {
      wcName,
      sourceId: found?.user.discord_id ?? null,
      displayName: found?.user.name ?? null,
      pointCount: found?.user.pointCount ?? 0,
      confidence: found ? confidence : 'none',
    });
  }

  return result;
}
