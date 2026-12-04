// Fullscreen map preview — wraps CommunityMap in a full-size Modal so the
// user can explore points at full canvas size. Inline previews on the My CSV
// and Community detail pages use CommunityMap directly without the modal.

import { Modal } from '@tpg-kit/ui';
import { CommunityMap } from './CommunityMap';
import type { Point } from '@tpg-kit/geo';

interface MapPreviewModalProps {
  isOpen: boolean;
  onClose: () => void;
  title: string;
  points: Point[];
}

export function MapPreviewModal(props: MapPreviewModalProps) {
  return (
    <Modal isOpen={props.isOpen} onClose={props.onClose} title={props.title} size="full">
      {/* Under 768 px (D55) the map fills the Modal's scroll body, max-h-[calc(90vh-4rem)] less its
          pb-safe padding, so none of it sits below the screen; from md up, 95vh less 4rem. */}
      <CommunityMap
        points={props.points}
        class="w-full h-[calc(90vh-4rem-env(safe-area-inset-bottom,0px))] md:h-[calc(95vh-4rem)]"
        showCountBadge
        fitToBounds
      />
    </Modal>
  );
}
