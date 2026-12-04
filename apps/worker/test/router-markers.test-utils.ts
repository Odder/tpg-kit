// A stand-in for every handler the router calls, for the router's dispatch table (router-cases):
// each answers 299 with the handler's name and what it was called with, so a case shows which
// handler a request reaches and with which arguments, through vi.mock (router.equivalence.test.ts).
// An argument `throw-here` throws instead, for the 500 guard.

/** A handler's argument as the table shows it. */
function shown(arg: unknown): string {
  if (typeof arg === 'string') return arg;
  if (arg && typeof arg === 'object' && 'headers' in arg && 'url' in arg) return '<request>';
  if (arg && typeof arg === 'object' && 'CSV_BUCKET' in arg) return '<env>';
  return `<${typeof arg}>`;
}

const marker =
  (name: string) =>
  async (...args: unknown[]): Promise<Response> => {
    if (args.includes('throw-here')) throw new Error(`${name} threw`);
    return new Response(JSON.stringify({ handler: name, args: args.map(shown) }), {
      status: 299,
      headers: { 'Content-Type': 'application/json', 'x-handler': name },
    });
  };

/** Every handler name the router imports. */
export const HANDLERS = [
  'handleListCsvs',
  'handleGetCsv',
  'handleGetMeta',
  'handleUploadCsv',
  'handlePatchMeta',
  'handleDeleteCsv',
  'handleMe',
  'handleAuthRefresh',
  'handleGetAliases',
  'handleOfficialProxy',
  'handleSheetsProxy',
  'handlePublishLeaderboard',
  'handleAdminListing',
  'handleAdminSetStatus',
  'handleGamesDirectory',
  'handleModerateListing',
  'handleSetListing',
  'handleGetLeaderboard',
  'handleGetLeaderboardKml',
  'handleGetLeaderboardMeta',
  'handleDeleteLeaderboard',
  'handleDeleteLive',
  'handleGetLive',
  'handlePutLive',
  'handleGetSeasonKml',
  'handleRenameLeaderboard',
  'handleCreateShortLink',
  'handleResolveShortLink',
  'handleCreateFairDraw',
  'handleGetFairDraw',
  'handleListBackups',
  'handleGetBackupManifest',
  'handlePutBackupManifest',
  'handleDeleteBackup',
  'handleGetBlob',
  'handleHeadBlob',
  'handlePutBlob',
  'handleGetTournament',
  'handleGetWorldCupConfig',
  'handleGetSeason',
  'handleGetSeasonFiles',
  'handleGetSeasonFile',
] as const;

export const handleListCsvs = marker('handleListCsvs');
export const handleGetCsv = marker('handleGetCsv');
export const handleGetMeta = marker('handleGetMeta');
export const handleUploadCsv = marker('handleUploadCsv');
export const handlePatchMeta = marker('handlePatchMeta');
export const handleDeleteCsv = marker('handleDeleteCsv');
export const handleMe = marker('handleMe');
export const handleAuthRefresh = marker('handleAuthRefresh');
export const handleGetAliases = marker('handleGetAliases');
export const handleOfficialProxy = marker('handleOfficialProxy');
export const handleSheetsProxy = marker('handleSheetsProxy');
export const handlePublishLeaderboard = marker('handlePublishLeaderboard');
export const handleAdminListing = marker('handleAdminListing');
export const handleAdminSetStatus = marker('handleAdminSetStatus');
export const handleGamesDirectory = marker('handleGamesDirectory');
export const handleModerateListing = marker('handleModerateListing');
export const handleSetListing = marker('handleSetListing');
export const handleGetLeaderboard = marker('handleGetLeaderboard');
export const handleGetLeaderboardKml = marker('handleGetLeaderboardKml');
export const handleGetLeaderboardMeta = marker('handleGetLeaderboardMeta');
export const handleDeleteLeaderboard = marker('handleDeleteLeaderboard');
export const handleDeleteLive = marker('handleDeleteLive');
export const handleGetLive = marker('handleGetLive');
export const handlePutLive = marker('handlePutLive');
export const handleGetSeasonKml = marker('handleGetSeasonKml');
export const handleRenameLeaderboard = marker('handleRenameLeaderboard');
export const handleCreateShortLink = marker('handleCreateShortLink');
export const handleResolveShortLink = marker('handleResolveShortLink');
export const handleCreateFairDraw = marker('handleCreateFairDraw');
export const handleGetFairDraw = marker('handleGetFairDraw');
export const handleListBackups = marker('handleListBackups');
export const handleGetBackupManifest = marker('handleGetBackupManifest');
export const handlePutBackupManifest = marker('handlePutBackupManifest');
export const handleDeleteBackup = marker('handleDeleteBackup');
export const handleGetBlob = marker('handleGetBlob');
export const handleHeadBlob = marker('handleHeadBlob');
export const handlePutBlob = marker('handlePutBlob');
export const handleGetTournament = marker('handleGetTournament');
export const handleGetWorldCupConfig = marker('handleGetWorldCupConfig');
export const handleGetSeason = marker('handleGetSeason');
export const handleGetSeasonFiles = marker('handleGetSeasonFiles');
export const handleGetSeasonFile = marker('handleGetSeasonFile');
