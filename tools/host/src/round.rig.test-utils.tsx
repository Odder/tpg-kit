// The Rig on the Round page's cases. The Rig is a private tool (D56): the Round page shows the site's
// roundAction slot (D65), which the recording holds as a dev-only Rig button and its modal.
// - RigModal: a placeholder for the Rig's modal, so round-goldens.json stays as recorded.
// - RigAction: what round.equivalence.test.tsx installs as the site's roundAction, standing in for the
//   private Rig's own (private/tools/rig): the recorded Rig button (with the slot's busy for
//   generating()) opening the placeholder. So the page, given a round action, shows what the recording
//   holds.
import { createSignal } from 'solid-js';
import { Button, Modal } from '@tpg-kit/ui';
import type { RoundActionProps } from '@tpg-kit/shell';
import type { GeneratedTarget } from '@tpg-kit/targets';

export function RigModal(props: {
  isOpen: boolean;
  onClose: () => void;
  /** Commit the rigged target set into the workspace (apply + fly + geocode). */
  onApply: (targets: GeneratedTarget[]) => void;
}) {
  return (
    <Modal isOpen={props.isOpen} onClose={props.onClose} title="Rig">
      <p class="text-sm text-text-muted">A stand-in for the Rig.</p>
    </Modal>
  );
}

export default function RigAction(props: RoundActionProps) {
  const [open, setOpen] = createSignal(false);
  return (
    <>
      <Button
        variant="secondary"
        class="flex-shrink-0"
        disabled={props.busy}
        title="Keep regenerating until a chosen player loses against the submissions on the board"
        onClick={() => setOpen(true)}
      >
        <span class="flex items-center gap-1.5">
          <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 15a3 3 0 100-6 3 3 0 000 6z" />
            <path
              stroke-linecap="round"
              stroke-linejoin="round"
              stroke-width="2"
              d="M19.4 15a1.65 1.65 0 00.33 1.82l.06.06a2 2 0 11-2.83 2.83l-.06-.06a1.65 1.65 0 00-1.82-.33 1.65 1.65 0 00-1 1.51V21a2 2 0 11-4 0v-.09A1.65 1.65 0 008 19.4a1.65 1.65 0 00-1.82.33l-.06.06a2 2 0 11-2.83-2.83l.06-.06a1.65 1.65 0 00.33-1.82 1.65 1.65 0 00-1.51-1H2a2 2 0 110-4h.09A1.65 1.65 0 003.6 8a1.65 1.65 0 00-.33-1.82l-.06-.06a2 2 0 112.83-2.83l.06.06a1.65 1.65 0 001.82.33H8a1.65 1.65 0 001-1.51V2a2 2 0 114 0v.09a1.65 1.65 0 001 1.51 1.65 1.65 0 001.82-.33l.06-.06a2 2 0 112.83 2.83l-.06.06a1.65 1.65 0 00-.33 1.82V8a1.65 1.65 0 001.51 1H22a2 2 0 110 4h-.09a1.65 1.65 0 00-1.51 1z"
            />
          </svg>
          Rig
        </span>
      </Button>
      <RigModal isOpen={open()} onClose={() => setOpen(false)} onApply={props.onApply} />
    </>
  );
}
