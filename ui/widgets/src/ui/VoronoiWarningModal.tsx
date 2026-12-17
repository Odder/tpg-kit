import { Modal } from '@tpg-kit/ui';
import { Button } from '@tpg-kit/ui';
import type { VoronoiGate } from '../hooks/useVoronoiGate';

/**
 * Shown when the user tries to enable voronoi regions on a huge dataset.
 * Wire directly to a VoronoiGate from useVoronoiGate.
 */
export function VoronoiWarningModal(props: { gate: VoronoiGate }) {
  return (
    <Modal isOpen={props.gate.warningOpen()} onClose={props.gate.dismissWarning} title="That's a lot of regions" size="sm">
      <div class="px-4 md:px-6 pb-4 md:pb-6 space-y-4">
        <p class="text-sm text-text-secondary">
          You have {props.gate.pointCount().toLocaleString('en-US')} points loaded, and I'd be building a region for every single one of them. It'll work, but
          computing and drawing that many cells can take a moment and may make the map feel sluggish while you pan around.
        </p>
        <div class="flex justify-end gap-2">
          <Button variant="secondary" onClick={props.gate.dismissWarning}>
            Never mind
          </Button>
          <Button variant="primary" onClick={props.gate.acceptWarning}>
            Build it anyway
          </Button>
        </div>
      </div>
    </Modal>
  );
}
