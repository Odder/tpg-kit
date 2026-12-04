// ─── Occurrence type ───

export type PointOccurrence =
  | { type: 'official'; game_id: number; round: number }
  | { type: 'unofficial'; tracker_id: number; unofficial_game_id: number; layer: string }
  // Locally-imported tracker data carries game names directly.
  // `server` is the Discord server (or "Official TPG API"), used to group the
  // occurrence list per server in the point popup.
  | { type: 'tracker'; game: string; season: string; round: string; server?: string };
