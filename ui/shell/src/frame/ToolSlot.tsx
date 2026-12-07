// A tool's component where the frame shows it (a manifest's slot, D11): a section's sub-nav control,
// the Share button's fallback, a status line in the user menu. The nav sits outside the page's
// <Errored>, and on Solid 2 an error nobody caught stops every update on the page for good, so each
// slot gets a boundary of its own here:
//
// - one that throws (as it renders, in a later update, in an effect, or as its code fails to load)
//   shows nothing, and the nav, the page and Settings go on working;
// - the error goes to the console, each one once, with the tool's id and the slot's name;
// - one that is still loading shows nothing either, and holds nothing else;
// - `retryOn` is another try: once the slot has failed, a change of what it reads resets the boundary,
//   so what failed runs once more. For a slot loaded with lazy() that asks for its code again: Solid
//   forgets a load that was rejected. The nav gives the path, so a slot that failed is tried again on
//   the next page. Without it the slot is tried again when it is next made (the user menu's status
//   lines, at each opening of the menu).
//
// It adds no element of its own.

import type { JSX } from '@solidjs/web';
import { createEffect, Errored, Loading, onSettled } from 'solid-js';

export interface ToolSlotProps {
  /** The tool that gave the slot. */
  toolId: string;
  /** The slot's name in the manifest (`subNav`, `shareFallback`, `userMenu.status`). */
  slot: string;
  /** Once the slot has failed, a change of this is another try. */
  retryOn?: unknown;
  /** Told that the slot failed (true), and that it is tried again or gone (false). */
  onFailed?: (failed: boolean) => void;
  children: JSX.Element;
}

export function ToolSlot(props: ToolSlotProps) {
  return (
    <Errored
      fallback={(error, reset) => (
        <SlotFailed toolId={props.toolId} slot={props.slot} retryOn={props.retryOn} onFailed={props.onFailed} error={error} reset={reset} />
      )}
    >
      <Loading>{props.children}</Loading>
    </Errored>
  );
}

/** What a failed slot shows: nothing. It says so on the console, tells the frame, and asks again when `retryOn` changes. */
function SlotFailed(props: Omit<ToolSlotProps, 'children'> & { error: () => unknown; reset: () => void }) {
  createEffect(
    () => ({ said: `[shell] tool "${props.toolId}": its ${props.slot} slot failed, and the frame goes on without it:`, error: props.error() }),
    ({ said, error }) => console.error(said, error),
  );
  createEffect(
    () => props.retryOn,
    () => props.reset(),
    { defer: true },
  );
  onSettled(() => {
    props.onFailed?.(true);
    return () => props.onFailed?.(false);
  });
  return null;
}
