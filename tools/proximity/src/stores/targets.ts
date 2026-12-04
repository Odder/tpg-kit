// Proximity's own target stores: the page instances of createTargetStore (@tpg-kit/widgets, beside
// TargetCard, D47), on localStorage. Their keys: tpg_closest_* and tpg_midpoint_* (_targets,
// _target_mode, _target_prov), with the legacy keys createTargetStore migrates from (tpg_target_coords
// and tpg_closest_line_end, tpg_targets).
import { createRoot } from 'solid-js';
import { createTargetStore } from '@tpg-kit/widgets';

// ========== Page-scoped instances ==========
// Module-level, so each gets a root of its own (its memos live as long as
// the app; without one Solid warns they "will never be disposed").

/** Target store for Closest pages (/closest/single, /closest/multi) */
export const closestTargets = createRoot(() => createTargetStore('tpg_closest', localStorage));

/** Target store for Midpoint pages (/midpoint/single, /midpoint/multi) */
export const midpointTargets = createRoot(() => createTargetStore('tpg_midpoint', localStorage));
