// The options every scoring in the host store passes (the board's BOARD_SCORING is the same for the
// public board). @tpg-kit/scoring takes the land check as ScoringOptions.isLand: this is the shell's
// isPointOnLand, so a formula that reads isLand scores a point at sea as sea. The store passes it to
// computeRoundOutcome (the round on screen, the live board) and to
// lockRoundIn and startNextRoundIn (@tpg-kit/browser/host: the lock and the next round).
import type { ScoringOptions } from '@tpg-kit/scoring';
import { isPointOnLand } from '@tpg-kit/shell/settings';

export const HOST_SCORING: ScoringOptions = { isLand: isPointOnLand };
