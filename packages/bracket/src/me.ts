// Finding the signed-in user in the draw.
//
// The naive version — compare the Discord display name to the Challonge name —
// fails for exactly the people it matters most for: anyone whose in-game name
// isn't their Discord name. So the real link is identity, not spelling: both
// sides resolve through the community alias map to a Discord account, and a
// match is when those agree. String comparison is only the fallback for when
// the map isn't loaded (signed out) or doesn't know someone.
//
// It's always overridable, and the override is remembered per tournament —
// getting told "that's not me" once should be enough.

import { identityKeys, normalizePlayerName, type AliasResolver } from '@tpg-kit/worldcup';
import type { TParticipant } from './types';

export type MeOverrides = Record<string, string | null>;

export interface MeGuess {
  index: number;
  participant: TParticipant;
  /** How we know: identity map, plain name match, or the user told us. */
  confidence: 'identity' | 'exact' | 'fuzzy' | 'manual';
}

/**
 * Which entrant is the signed-in user, if any.
 *
 * @param names  the Discord names worth trying, best first — the username
 *               (which is the alias map's canonical key) before the display name.
 * @param overrides  the user's own pick per tournament slug, as the app keeps it: an entrant's
 *                   name, or null for "I'm not in this one".
 */
export function findMe(
  slug: string,
  participants: TParticipant[],
  names: (string | null | undefined)[],
  alias?: AliasResolver,
  overrides: MeOverrides = {},
): MeGuess | null {
  const pinned = overrides[slug];
  if (pinned !== undefined) {
    if (pinned === null) return null; // explicitly "I'm not in this one"
    const index = participants.findIndex((p) => p.name === pinned);
    if (index >= 0) return { index, participant: participants[index], confidence: 'manual' };
  }

  const mine = identityKeys(names, alias);
  if (mine.size === 0) return null;

  // 1. Same Discord account, whatever the two names look like.
  if (alias) {
    for (let i = 0; i < participants.length; i++) {
      const theirs = identityKeys([participants[i].name], alias);
      for (const key of theirs) {
        if (mine.has(key)) {
          return { index: i, participant: participants[i], confidence: 'identity' };
        }
      }
    }
  }

  // 2. The name itself, which is right often enough to be worth trying.
  const normalized = participants.map((p) => normalizePlayerName(p.name));
  for (const candidate of mine) {
    const exact = normalized.indexOf(candidate);
    if (exact >= 0) {
      return { index: exact, participant: participants[exact], confidence: 'exact' };
    }
  }
  for (const candidate of mine) {
    if (candidate.length < 4) continue;
    const loose = normalized.findIndex((p) => p.length >= 4 && (p.includes(candidate) || candidate.includes(p)));
    if (loose >= 0) {
      return { index: loose, participant: participants[loose], confidence: 'fuzzy' };
    }
  }
  return null;
}
