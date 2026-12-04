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
//
// This is the storage half: the matching is @tpg-kit/bracket's findMe, which reads no storage, so
// this one hands it the picks stored under tpg_tt_me.

import { findMe as findMeIn, type MeGuess, type MeOverrides, type TParticipant } from '@tpg-kit/bracket';
import type { AliasResolver } from '@tpg-kit/worldcup';

const ME_KEY = 'tpg_tt_me';

function loadOverrides(): MeOverrides {
  try {
    const raw = localStorage.getItem(ME_KEY);
    if (raw) return JSON.parse(raw) as MeOverrides;
  } catch {}
  return {};
}

/** Pin (or, with null, un-pin) which entrant the signed-in user is. */
export function saveMe(slug: string, participantName: string | null): void {
  const overrides = loadOverrides();
  overrides[slug] = participantName;
  try {
    localStorage.setItem(ME_KEY, JSON.stringify(overrides));
  } catch {}
}

/**
 * Which entrant is the signed-in user, if any.
 *
 * @param names  the Discord names worth trying, best first — the username
 *               (which is the alias map's canonical key) before the display name.
 */
export function findMe(slug: string, participants: TParticipant[], names: (string | null | undefined)[], alias?: AliasResolver): MeGuess | null {
  return findMeIn(slug, participants, names, alias, loadOverrides());
}
