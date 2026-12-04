import { Switch, Match } from 'solid-js';

/** Whether the signed-in user has submitted the current round. */
export type SubStatus = 'submitted' | 'missing' | 'none';

/**
 * Per-game tag for the "My games" view: an affirmative green "Submitted" once
 * you're in the current round, a quieter orange "Not submitted" otherwise.
 * Renders nothing for 'none' (no live round / not applicable).
 */
export function SubmissionTag(props: { status: SubStatus }) {
  return (
    <Switch>
      <Match when={props.status === 'submitted'}>
        <span class="inline-flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wide px-1.5 py-0.5 rounded-full bg-accent-green/15 text-accent-green border border-accent-green/25 whitespace-nowrap">
          <svg class="w-2.5 h-2.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="3" d="M5 13l4 4L19 7" />
          </svg>
          Submitted
        </span>
      </Match>
      <Match when={props.status === 'missing'}>
        <span class="inline-flex items-center text-[10px] font-semibold uppercase tracking-wide px-1.5 py-0.5 rounded-full bg-accent-orange/15 text-accent-orange border border-accent-orange/25 whitespace-nowrap">
          Not submitted
        </span>
      </Match>
    </Switch>
  );
}
