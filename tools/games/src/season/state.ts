// Shared view state of the Season Explorer.

export type ExplorerView = 'round' | 'player' | 'season';

/** Optional map layers (round view, plus the season view's popular spots). */
export interface ExplorerLayers {
  /** Lines from each counted submission to the target. */
  lines: boolean;
  /** Each player's closest known photo, when they played something else. */
  best: boolean;
  /** Posts that were replaced before the round closed. */
  changes: boolean;
  /** The crowd's median guess. */
  crowd: boolean;
  /** The season's most-played submission spots. */
  spots: boolean;
}

export const DEFAULT_LAYERS: ExplorerLayers = { lines: true, best: false, changes: false, crowd: false, spots: true };

export const FINDER_COLOR = '#eab308';
export const SUBMISSION_COLOR = '#3b82f6';
export const TARGET_COLOR = '#ef4444';
export const BEST_COLOR = '#94a3b8';
export const CROWD_COLOR = '#a855f7';
