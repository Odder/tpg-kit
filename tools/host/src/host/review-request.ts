// "Review" from the round bar opens Review, which lives on the Submissions page.
// The bar asks here and goes there; the page opens it once it's on screen. Tab-only.
//
// Each ask is its own value: a count that only goes up. The page's effect follows the count and takes
// an ask by noting, plainly, how many it has taken. It used to be a flag the taker put back down,
// which is the effect writing what it reads: it ran a second time for nothing, and Solid says so.

import { createSignal } from 'solid-js';

/** How many times Review has been asked for. */
const [reviewAsked, setReviewAsked] = createSignal(0);
/** The same, kept plainly, and how many of those asks were taken: an ask is taken where nothing tracks, and straight after it's made. */
let asked = 0;
let taken = 0;

export function askForReview(): void {
  asked += 1;
  setReviewAsked(asked);
}

/** True once per ask: the Submissions page takes it and opens Review. */
export function takeReviewAsk(): boolean {
  if (taken === asked) return false;
  taken = asked;
  return true;
}

export { reviewAsked };
