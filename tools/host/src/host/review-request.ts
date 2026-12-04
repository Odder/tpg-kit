// "Review" from the round bar opens Review, which lives on the Submissions page.
// The bar asks here and goes there; the page opens it once it's on screen. Tab-only.

import { createSignal } from 'solid-js';

const [reviewAsked, setReviewAsked] = createSignal(false);

export function askForReview(): void {
  setReviewAsked(true);
}

/** True once per ask: the Submissions page takes it and opens Review. */
export function takeReviewAsk(): boolean {
  if (!reviewAsked()) return false;
  setReviewAsked(false);
  return true;
}

export { reviewAsked };
