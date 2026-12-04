import { createSignal, type Accessor } from 'solid-js';

/** Above this many points, voronoi never turns on by itself — the user has to
 * confirm a slow-build warning first (once per session). */
export const VORONOI_WARNING_THRESHOLD = 50_000;

export interface VoronoiGate {
  /** Whether the voronoi layer should actually render right now. */
  active: Accessor<boolean>;
  /** Pass as the toggle's onChange — opens the warning instead when the dataset is huge. */
  request: (checked: boolean) => void;
  /** Warning modal visibility + handlers, render a VoronoiWarningModal with these. */
  warningOpen: Accessor<boolean>;
  acceptWarning: () => void;
  dismissWarning: () => void;
  pointCount: Accessor<number>;
}

/**
 * Gates a persisted voronoi on/off preference behind a dataset-size check.
 *
 * The persisted preference (`wanted`/`setWanted`) is owned by the page — this
 * hook only decides whether it may take effect: above the threshold the layer
 * stays off on load even if the stored preference is "on", and turning it on
 * requires confirming the warning.
 *
 * A confirmation covers the size it was given at, not the session: if the
 * dataset grows past the confirmed count while the layer is on (say a settings
 * change turns 60k midpoints into 5 million), the layer drops off and the next
 * enable re-prompts with the new number. Turning it off also resets the
 * confirmation, so every explicit enable above the threshold asks again.
 */
export function useVoronoiGate(opts: { wanted: Accessor<boolean>; setWanted: (v: boolean) => void; pointCount: Accessor<number> }): VoronoiGate {
  // Point count the user last said yes to (0 = no confirmation)
  const [confirmedCount, setConfirmedCount] = createSignal(0);
  const [warningOpen, setWarningOpen] = createSignal(false);

  const isLarge = () => opts.pointCount() > VORONOI_WARNING_THRESHOLD;
  const active = () => opts.wanted() && (!isLarge() || opts.pointCount() <= confirmedCount());

  return {
    active,
    request(checked: boolean) {
      if (!checked) {
        opts.setWanted(false);
        setConfirmedCount(0);
        return;
      }
      if (isLarge() && opts.pointCount() > confirmedCount()) {
        setWarningOpen(true);
        return;
      }
      opts.setWanted(true);
    },
    warningOpen,
    acceptWarning() {
      setConfirmedCount(opts.pointCount());
      setWarningOpen(false);
      opts.setWanted(true);
    },
    dismissWarning() {
      setWarningOpen(false);
    },
    pointCount: opts.pointCount,
  };
}
