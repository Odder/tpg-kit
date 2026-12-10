// "This page ran into an error and stopped": what the page's area shows once the page has thrown and
// nothing of its own caught it. ShellApp's frame puts it there (the <Errored> around the routed page),
// under the nav, which goes on working, and on a standalone page too. The look is the storage
// notice's (./StorageNotice.tsx): a tinted, bordered row with the same mark. role="alert", so it's
// announced at once. It holds no state of its own.
//
// FrameError is the same notice for the frame itself: what the whole site shows once something outside
// the page's area has thrown (the nav, the user menu, the Settings modal) and nothing caught it.
// ShellApp's last boundary puts it there, in place of the nav and the page. It has "Reload" only.

import type { JSX } from '@solidjs/web';

export interface PageErrorProps {
  /** What was thrown: an Error, or anything else. */
  error: unknown;
  /** "Try again": run what failed once more. */
  onRetry: () => void;
  /** "Reload": load the page again. */
  onReload: () => void;
}

export interface FrameErrorProps {
  /** What was thrown: an Error, or anything else. */
  error: unknown;
  /** "Reload": load the page again. */
  onReload: () => void;
}

/** What the notice says. */
export const PAGE_ERROR_HEADING = 'This page ran into an error and stopped.';
export const PAGE_ERROR_ADVICE = 'Try again, or reload the page if it keeps happening.';
/** What the frame's says. */
export const FRAME_ERROR_HEADING = 'The site ran into an error and stopped.';
export const FRAME_ERROR_ADVICE = 'Reload the page to get it going again.';

/** What the details show: an Error's message (its name when it has none), anything else as text. */
export function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message || error.name;
  try {
    return String(error);
  } catch {
    return 'An error with no message.';
  }
}

/** The notice's markup, for the page and for the frame: the mark, the two lines, the actions it is given, and the error under Details. */
function ErrorNotice(props: { heading: string; advice: string; error: unknown; children: JSX.Element }) {
  return (
    <div class="mx-2 mt-2 flex items-start gap-2 rounded-lg border border-accent-orange/25 bg-accent-orange/[0.07] px-2.5 py-1.5" role="alert">
      <svg class="w-3.5 h-3.5 mt-0.5 text-accent-orange shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
        <path
          stroke-linecap="round"
          stroke-linejoin="round"
          stroke-width="2"
          d="M12 9v3.75m-9.303 3.376c-.866 1.5.217 3.374 1.948 3.374h14.71c1.73 0 2.813-1.874 1.948-3.374L13.949 3.378c-.866-1.5-3.032-1.5-3.898 0L2.697 16.126zM12 15.75h.007v.008H12v-.008z"
        />
      </svg>
      <div class="flex-1 min-w-0">
        <h2 class="text-xs font-medium text-text-primary">{props.heading}</h2>
        <p class="text-[11px] text-text-secondary">{props.advice}</p>
        <div class="mt-1 flex items-center gap-3">{props.children}</div>
        <details class="mt-1">
          <summary class="cursor-pointer text-[11px] text-text-muted hover:text-text-secondary">Details</summary>
          <pre class="mt-1 max-h-40 overflow-auto whitespace-pre-wrap break-words font-mono text-[11px] text-text-secondary select-text">
            {errorMessage(props.error)}
          </pre>
        </details>
      </div>
    </div>
  );
}

const ACTION = 'text-[11px] font-medium text-accent-blue hover:underline';

export function PageError(props: PageErrorProps) {
  return (
    <ErrorNotice heading={PAGE_ERROR_HEADING} advice={PAGE_ERROR_ADVICE} error={props.error}>
      <button type="button" class={ACTION} onClick={() => props.onRetry()}>
        Try again
      </button>
      <button type="button" class={ACTION} onClick={() => props.onReload()}>
        Reload
      </button>
    </ErrorNotice>
  );
}

/** The same notice for the whole frame: there is nothing to try again, only the page to load again. */
export function FrameError(props: FrameErrorProps) {
  return (
    <ErrorNotice heading={FRAME_ERROR_HEADING} advice={FRAME_ERROR_ADVICE} error={props.error}>
      <button type="button" class={ACTION} onClick={() => props.onReload()}>
        Reload
      </button>
    </ErrorNotice>
  );
}
