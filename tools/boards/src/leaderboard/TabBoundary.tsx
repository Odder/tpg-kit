// Each tab's panel sits under a boundary of its own. A board is JSON a host published, and a tab that
// can't read it would otherwise throw to the shell's page boundary, which takes the masthead and the tab
// bar with it, and a published board has no nav to leave by. Here a tab that throws breaks alone: its
// panel says so, and the masthead, the tab bar and the other tabs go on working.
//
// There is nothing to try again (the board won't change until it is published again), so the notice has
// no button. Picking another tab makes that tab's panel anew. A new board on screen (published again, or
// a post folded in) tries the tab again by itself: what threw is a computation over the board, and the
// boundary shows the tab again once it works the new board out without throwing. (A tab reads the board
// where Solid tracks it: the one read in a setup that runs once, the Scoring sandbox's first seeding,
// catches its own failure.) The error goes to the console once while the tab is open, however many new
// boards it fails on the same way.
//
// The look is the shell's notices' (ui/shell's PageError): a tinted, bordered row with their mark.

import type { JSX } from '@solidjs/web';
import { createEffect, Errored } from 'solid-js';

/** What the notice says. */
export const TAB_PROBLEM_HEADING = "This tab ran into a problem with the board's data.";
export const TAB_PROBLEM_ADVICE = 'The other tabs still work.';

/** What tells one error from another here: an Error's name and message, a string as it is, else its type. */
const gist = (error: unknown): string => (error instanceof Error ? `${error.name}: ${error.message}` : typeof error === 'string' ? error : typeof error);

/** A tab's panel: `tab` names it on the console. */
export function TabBoundary(props: { tab: string; children: JSX.Element }) {
  // What the console was last told for this tab.
  let last: string | null = null;
  const report = (tab: string, error: unknown) => {
    if (gist(error) === last) return;
    last = gist(error);
    console.error(`[boards] the ${tab} tab couldn't show this board:`, error);
  };
  return (
    <Errored
      fallback={(error) => {
        createEffect(
          () => [props.tab, error()] as const,
          ([tab, e]) => report(tab, e),
        );
        return <TabProblem />;
      }}
    >
      {props.children}
    </Errored>
  );
}

function TabProblem() {
  return (
    <div class="flex items-start gap-2 rounded-lg border border-accent-orange/25 bg-accent-orange/[0.07] px-2.5 py-1.5" role="alert">
      <svg class="w-3.5 h-3.5 mt-0.5 text-accent-orange shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
        <path
          stroke-linecap="round"
          stroke-linejoin="round"
          stroke-width="2"
          d="M12 9v3.75m-9.303 3.376c-.866 1.5.217 3.374 1.948 3.374h14.71c1.73 0 2.813-1.874 1.948-3.374L13.949 3.378c-.866-1.5-3.032-1.5-3.898 0L2.697 16.126zM12 15.75h.007v.008H12v-.008z"
        />
      </svg>
      <div class="flex-1 min-w-0">
        <h2 class="text-xs font-medium text-text-primary">{TAB_PROBLEM_HEADING}</h2>
        <p class="text-[11px] text-text-secondary">{TAB_PROBLEM_ADVICE}</p>
      </div>
    </div>
  );
}
