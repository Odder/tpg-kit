import { Show } from 'solid-js';

/**
 * The "score as" mark — a submission scored from somewhere other than where it
 * sits (a host ruling). A dot with a dashed hop to a ring, the same picture the
 * maps draw. Shared by the host tool and the public board.
 */
export function ScoreAsIcon(props: { class?: string; title?: string }) {
  return (
    <svg class={props.class ?? 'w-3.5 h-3.5'} fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden={props.title ? undefined : 'true'}>
      <Show when={props.title}>
        <title>{props.title}</title>
      </Show>
      <circle cx="5.5" cy="18.5" r="2.5" fill="currentColor" stroke="none" />
      <path stroke-linecap="round" stroke-width="2" stroke-dasharray="2 3" d="M8 16l6.5-6.5" />
      <circle cx="17" cy="7" r="4.5" stroke-width="2" />
    </svg>
  );
}
