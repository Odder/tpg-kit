// "This page ran into an error and stopped": what the page's area shows once the page has thrown and
// nothing of its own caught it. ShellApp's frame puts it there (the <Errored> around the routed page),
// under the nav, which goes on working, and on a standalone page too. The look is the storage
// notice's (./StorageNotice.tsx): a tinted, bordered row with the same mark. role="alert", so it's
// announced at once. It holds no state of its own.

export interface PageErrorProps {
  /** What was thrown: an Error, or anything else. */
  error: unknown;
  /** "Try again": run what failed once more. */
  onRetry: () => void;
  /** "Reload": load the page again. */
  onReload: () => void;
}

/** What the notice says. */
export const PAGE_ERROR_HEADING = 'This page ran into an error and stopped.';
export const PAGE_ERROR_ADVICE = 'Try again, or reload the page if it keeps happening.';

/** What the details show: an Error's message (its name when it has none), anything else as text. */
export function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message || error.name;
  try {
    return String(error);
  } catch {
    return 'An error with no message.';
  }
}

export function PageError(props: PageErrorProps) {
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
        <h2 class="text-xs font-medium text-text-primary">{PAGE_ERROR_HEADING}</h2>
        <p class="text-[11px] text-text-secondary">{PAGE_ERROR_ADVICE}</p>
        <div class="mt-1 flex items-center gap-3">
          <button type="button" class="text-[11px] font-medium text-accent-blue hover:underline" onClick={() => props.onRetry()}>
            Try again
          </button>
          <button type="button" class="text-[11px] font-medium text-accent-blue hover:underline" onClick={() => props.onReload()}>
            Reload
          </button>
        </div>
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
