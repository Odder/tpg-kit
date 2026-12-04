// The scoring options every replay on the board passes: the app's land check,
// @tpg-kit/shell/settings' isPointOnLand. @tpg-kit/board's breakdowns and sandbox take it as an
// option; without it every point would count as land, and a formula that reads isLand would replay
// differently from how the board was scored. One object for every caller (the data tabs' breakdowns,
// the demo boards' scoring, the page's live fold), so the per-round breakdown cache always answers for
// the same options, and the round in play is scored with the land check its breakdowns replay with.
// The Scoring page, map tabs and D48's line (engine-note.ts) pass it too; scoring-options.test.ts
// checks every call does.
import type { ScoringOptions } from '@tpg-kit/scoring';
import { isPointOnLand } from '@tpg-kit/shell/settings';

export const BOARD_SCORING: ScoringOptions = { isLand: isPointOnLand };
