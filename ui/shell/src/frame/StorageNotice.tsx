// "I couldn't save your layout": the frame's one notice that the browser's storage refused a call.
// ShellApp's frame shows it under the nav while ../storage-notice.ts says so (a failure this
// session, not put away yet), and never on a standalone page. The look is the tracker's paused
// notice's (@tpg-kit/widgets' TrackerPausedNotice): an orange-tinted bordered row with role="status",
// so it's announced without taking the focus. It holds no state of its own.

export interface StorageNoticeProps {
  /** "Check storage": open the Settings modal on its Storage tab. */
  onCheck: () => void;
  /** Put the notice away for the session. */
  onDismiss: () => void;
}

/** What the notice says. */
export const STORAGE_NOTICE =
  "I couldn't save your layout in this browser. Its storage is full or blocked, so things like folded panels won't be remembered. Everything else still works.";

export function StorageNotice(props: StorageNoticeProps) {
  return (
    <div class="mx-2 mt-2 flex items-center gap-2 rounded-lg border border-accent-orange/25 bg-accent-orange/[0.07] px-2.5 py-1.5" role="status">
      <svg class="w-3.5 h-3.5 text-accent-orange shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
        <path
          stroke-linecap="round"
          stroke-linejoin="round"
          stroke-width="2"
          d="M12 9v3.75m-9.303 3.376c-.866 1.5.217 3.374 1.948 3.374h14.71c1.73 0 2.813-1.874 1.948-3.374L13.949 3.378c-.866-1.5-3.032-1.5-3.898 0L2.697 16.126zM12 15.75h.007v.008H12v-.008z"
        />
      </svg>
      <p class="text-[11px] text-text-secondary flex-1 min-w-0">
        {STORAGE_NOTICE}{' '}
        <button type="button" class="text-[11px] font-medium text-accent-blue hover:underline" onClick={() => props.onCheck()}>
          Check storage
        </button>
      </p>
      <button
        type="button"
        class="shrink-0 p-1 rounded-md text-text-muted hover:text-text-primary hover:bg-white/5 transition-colors"
        aria-label="Dismiss"
        title="Dismiss"
        onClick={() => props.onDismiss()}
      >
        <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
          <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12" />
        </svg>
      </button>
    </div>
  );
}
