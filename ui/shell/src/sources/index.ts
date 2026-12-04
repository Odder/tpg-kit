// @tpg-kit/shell/sources: where player data and datasets come from (D47):
// - the players facade (./players.ts), routed by the playerSource setting;
// - the tracker as a player source (./tracker-source.ts);
// - a saved dataset's points (./points.ts) and its tracker link (./player-link-sync.ts);
// - loadEditorFilePoints (./dataset-sources.ts: the rest of the dataset sources are
//   @tpg-kit/browser/datasets');
// - a picker's kept upload, saveToStorage and loadFromStorage (@tpg-kit/browser/datasets'), the two
//   the widgets' Services.sources names.

export {
  type User,
  fuzzySearchPlayers,
  fuzzySearchPlayersScored,
  fuzzySearchUsers,
  relevanceScore,
  relevanceThreshold,
  type ScoredPlayer,
  fetchPlayers,
  fetchSubmissions,
  fetchPlayerData,
  findPlayerByName,
  getPlayerById,
  clearAllUserCache,
  fetchUserList,
  fetchUserPoints,
} from './players';
export { trackerPlayerPoints, isTrackerId, listTrackerPlayers, loadTrackerPlayerPoints, trackerIdToName } from './tracker-source';
export { loadDatasetPoints, loadDatasetPointsWithRounds } from './points';
export { linkedPoints, linkedRounds, trackerNewerThan, syncSavedDataset } from './player-link-sync';
export { loadEditorFilePoints } from './dataset-sources';
export { saveToStorage, loadFromStorage } from '@tpg-kit/browser/datasets';
