// Path dispatch for the Worker.
//
// We have six endpoints, so a router library would be overkill — a handful
// of `if` blocks is clearer and ships zero KB of dependencies.
//
// Note on path collision: `/csvs/me` MUST be matched before `/csvs/:id`,
// otherwise the regex eats it as a discord ID literally named "me".

import { handleOptions, withCors } from './lib/cors';
import { handleListCsvs } from './routes/list';
import { handleGetCsv, handleGetMeta } from './routes/get';
import { handleUploadCsv } from './routes/upload';
import { handlePatchMeta } from './routes/patch-meta';
import { handleDeleteCsv } from './routes/delete';
import { handleMe } from './routes/me';
import { handleAuthRefresh } from './routes/auth-refresh';
import { handleGetAliases } from './routes/aliases';
import { handleOfficialProxy } from './routes/official';
import { handleSheetsProxy } from './routes/sheets';
import { handlePublishLeaderboard } from './leaderboard/publish';
import { handleAdminListing, handleAdminSetStatus, handleGamesDirectory, handleModerateListing, handleSetListing } from './leaderboard/listing';
import { handleGetLeaderboard, handleGetLeaderboardKml, handleGetLeaderboardMeta } from './leaderboard/get';
import { handleDeleteLeaderboard } from './leaderboard/delete';
import { handleDeleteLive, handleGetLive, handlePutLive } from './leaderboard/live';
import { handleGetSeasonKml } from './seasons/get';
import { handleRenameLeaderboard } from './leaderboard/rename';
import { handleCreateShortLink } from './short/create';
import { handleResolveShortLink } from './short/resolve';
import { handleCreateFairDraw } from './fairdraw/create';
import { handleGetFairDraw } from './fairdraw/get';
import { handleListBackups } from './backup/list';
import { handleGetBackupManifest } from './backup/get-manifest';
import { handlePutBackupManifest } from './backup/put-manifest';
import { handleDeleteBackup } from './backup/delete';
import { handleGetBlob, handleHeadBlob, handlePutBlob } from './backup/blob';
import { handleGetTournament } from './data/tournaments';
import { handleGetWorldCupConfig } from './data/worldcup';
import { handleGetSeason, handleGetSeasonFile, handleGetSeasonFiles } from './data/seasons';
import type { Env } from './types';

export async function route(request: Request, env: Env): Promise<Response> {
  // Preflight — never goes through any route handler.
  if (request.method === 'OPTIONS') {
    return handleOptions(request);
  }

  const url = new URL(request.url);
  const path = url.pathname;
  const method = request.method;

  // POST /auth/refresh — renew a Discord access token; adds the client secret
  // the browser can't hold.
  if (path === '/auth/refresh' && method === 'POST') {
    return withCors(await handleAuthRefresh(request, env), request);
  }

  // GET /me — current user from Bearer token.
  if (path === '/me' && method === 'GET') {
    return withCors(await handleMe(request), request);
  }

  // GET /aliases — redacted alias map (auth-gated; canonical_name + aliases,
  // never Discord ids). Cached client-side; drives offline name↔handle matching.
  if (path === '/aliases' && method === 'GET') {
    return withCors(await handleGetAliases(request, env), request);
  }

  // GET /csvs — full library list, filtered by requester's permissions.
  if (path === '/csvs' && method === 'GET') {
    return withCors(await handleListCsvs(env, request), request);
  }

  // ─── Short links (anonymous URL shortener for share/export) ───

  // POST /s — mint a short code for a long share URL.
  if (path === '/s' && method === 'POST') {
    return withCors(await handleCreateShortLink(request, env), request);
  }

  // GET /s/:code — 302 to the stored URL. Served both here (tpg-csv.odder.dev)
  // and, via the wrangler route, at tpg.odder.dev/s/:code.
  const shortMatch = path.match(/^\/s\/([^/]+)$/);
  if (shortMatch && method === 'GET') {
    return withCors(await handleResolveShortLink(env, shortMatch[1]), request);
  }

  // ─── Fair Draw contracts (anonymous, immutable, public draw rules) ───

  // POST /fairdraw — store a committed contract, mint a code.
  if (path === '/fairdraw' && method === 'POST') {
    return withCors(await handleCreateFairDraw(request, env), request);
  }

  // GET /fairdraw/:code — fetch a stored contract by code.
  const fairMatch = path.match(/^\/fairdraw\/([^/]+)$/);
  if (fairMatch && method === 'GET') {
    return withCors(await handleGetFairDraw(env, fairMatch[1]), request);
  }

  // GET /official/* — CORS passthrough for the official TPG API (no CORS of its own).
  const officialMatch = path.match(/^\/official\/(.+)$/);
  if (officialMatch && method === 'GET') {
    return withCors(await handleOfficialProxy(officialMatch[1], url.search), request);
  }

  // GET /sheets/{sheetId}/{gid} — CORS passthrough for public Google Sheets CSV.
  const sheetsMatch = path.match(/^\/sheets\/([\w-]+)\/(\d+)$/);
  if (sheetsMatch && method === 'GET') {
    return withCors(await handleSheetsProxy(sheetsMatch[1], sheetsMatch[2]), request);
  }

  // PUT/PATCH/DELETE /csvs/me — auth-required writes against the caller's
  // own slot. Matched before the generic /csvs/:id pattern below.
  if (path === '/csvs/me') {
    if (method === 'PUT') {
      return withCors(await handleUploadCsv(request, env), request);
    }
    if (method === 'PATCH') {
      return withCors(await handlePatchMeta(request, env), request);
    }
    if (method === 'DELETE') {
      return withCors(await handleDeleteCsv(request, env), request);
    }
    return withCors(new Response('Method not allowed', { status: 405 }), request);
  }

  // GET /csvs/:id/meta
  const metaMatch = path.match(/^\/csvs\/([^/]+)\/meta$/);
  if (metaMatch && method === 'GET') {
    return withCors(await handleGetMeta(env, metaMatch[1], request), request);
  }

  // GET /csvs/:id — raw CSV bytes.
  const csvMatch = path.match(/^\/csvs\/([^/]+)$/);
  if (csvMatch && method === 'GET') {
    return withCors(await handleGetCsv(env, csvMatch[1], request), request);
  }

  // ─── Context backups (auth-required, per-user namespace) ───

  // GET /backups/me/contexts — the caller's backed-up contexts.
  if (path === '/backups/me/contexts' && method === 'GET') {
    return withCors(await handleListBackups(request, env), request);
  }

  // GET/PUT/DELETE /backups/me/contexts/:ctxId — one context's manifest.
  const backupCtxMatch = path.match(/^\/backups\/me\/contexts\/([^/]+)$/);
  if (backupCtxMatch) {
    const ctxId = backupCtxMatch[1];
    if (method === 'GET') return withCors(await handleGetBackupManifest(request, env, ctxId), request);
    if (method === 'PUT') return withCors(await handlePutBackupManifest(request, env, ctxId), request);
    if (method === 'DELETE') return withCors(await handleDeleteBackup(request, env, ctxId), request);
    return withCors(new Response('Method not allowed', { status: 405 }), request);
  }

  // HEAD/GET/PUT /backups/me/blobs/:hash — content-addressed blob storage.
  const backupBlobMatch = path.match(/^\/backups\/me\/blobs\/([0-9a-f]{64})$/);
  if (backupBlobMatch) {
    const hash = backupBlobMatch[1];
    if (method === 'HEAD') return withCors(await handleHeadBlob(request, env, hash), request);
    if (method === 'GET') return withCors(await handleGetBlob(request, env, hash), request);
    if (method === 'PUT') return withCors(await handlePutBlob(request, env, hash), request);
    return withCors(new Response('Method not allowed', { status: 405 }), request);
  }

  // GET /seasons/:id.kml — a finished season's tracker KML, for members of the
  // season's Discord server (the season file is in R2, under data/: D68).
  const seasonKmlMatch = path.match(/^\/seasons\/([^/]+)\.kml$/);
  if (seasonKmlMatch && method === 'GET') {
    return withCors(await handleGetSeasonKml(env, seasonKmlMatch[1], request), request);
  }

  // ─── The site's R2 data (D68: in the bucket under data/) ───
  // Public, and GET only, as the mock serves them (packages/client mock/worker/index.ts).
  if (method === 'GET') {
    // GET /tournaments/:slug.json — a tournament's Challonge snapshot.
    const tournamentMatch = path.match(/^\/tournaments\/([^/]+)\.json$/);
    if (tournamentMatch) return withCors(await handleGetTournament(env, tournamentMatch[1], request), request);

    // GET /worldcup/config — the World Cup forecast's source config.
    if (path === '/worldcup/config') return withCors(await handleGetWorldCupConfig(env, request), request);

    // GET /seasons/:id/files.json — a season's downloads, only the ones R2 holds.
    const seasonFilesMatch = path.match(/^\/seasons\/([^/]+)\/files\.json$/);
    if (seasonFilesMatch) return withCors(await handleGetSeasonFiles(env, seasonFilesMatch[1], request), request);

    // GET /seasons/:id/files/:name — one of them.
    const seasonFileMatch = path.match(/^\/seasons\/([^/]+)\/files\/([^/]+)$/);
    if (seasonFileMatch) {
      return withCors(await handleGetSeasonFile(env, seasonFileMatch[1], seasonFileMatch[2], request), request);
    }

    // GET /seasons/:id.json — a season's file.
    const seasonMatch = path.match(/^\/seasons\/([^/]+)\.json$/);
    if (seasonMatch) return withCors(await handleGetSeason(env, seasonMatch[1], request), request);
  }

  // ─── Published leaderboards (keyed by pretty slug, many-per-user) ───

  // GET /games-directory — the moderated Games-page directory, scoped to the
  // caller's Discord servers. (There's no GET /leaderboards listing every
  // public board with its server to anyone, for that reason.)
  if (path === '/games-directory' && method === 'GET') {
    return withCors(await handleGamesDirectory(request, env), request);
  }

  // Games-page moderation (admin-only; see leaderboard/listing.ts).
  if (path === '/admin/listing' && method === 'GET') {
    return withCors(await handleAdminListing(request, env), request);
  }
  // End (or reopen) any board — for hosts who never mark theirs finished.
  const adminStatusMatch = path.match(/^\/admin\/leaderboards\/([^/]+)\/status$/);
  if (adminStatusMatch && method === 'POST') {
    return withCors(await handleAdminSetStatus(request, env, adminStatusMatch[1]), request);
  }
  const adminListingMatch = path.match(/^\/admin\/listing\/([^/]+)$/);
  if (adminListingMatch && method === 'POST') {
    return withCors(await handleModerateListing(request, env, adminListingMatch[1]), request);
  }

  // POST /leaderboards/:slug/listing — owner requests/withdraws Games-page listing.
  const lbListingMatch = path.match(/^\/leaderboards\/([^/]+)\/listing$/);
  if (lbListingMatch && method === 'POST') {
    return withCors(await handleSetListing(request, env, lbListingMatch[1]), request);
  }

  // GET /leaderboards/:slug/meta — metadata only (matched before /:slug).
  const lbMetaMatch = path.match(/^\/leaderboards\/([^/]+)\/meta$/);
  if (lbMetaMatch && method === 'GET') {
    return withCors(await handleGetLeaderboardMeta(env, lbMetaMatch[1], request), request);
  }

  // GET /leaderboards/:slug.kml — combined-rounds KML (matched before /:slug so
  // the `.kml` suffix isn't swallowed into the slug and 404'd).
  const lbKmlMatch = path.match(/^\/leaderboards\/([^/]+)\.kml$/);
  if (lbKmlMatch && method === 'GET') {
    return withCors(await handleGetLeaderboardKml(env, lbKmlMatch[1], request), request);
  }

  // POST /leaderboards/:slug/rename — move a board to a new slug (owner-only).
  const lbRenameMatch = path.match(/^\/leaderboards\/([^/]+)\/rename$/);
  if (lbRenameMatch && method === 'POST') {
    return withCors(await handleRenameLeaderboard(request, env, lbRenameMatch[1]), request);
  }

  // GET/PUT/DELETE /leaderboards/:slug/live — the round in play (see leaderboard/live.ts).
  const lbLiveMatch = path.match(/^\/leaderboards\/([^/]+)\/live$/);
  if (lbLiveMatch) {
    const slug = lbLiveMatch[1];
    if (method === 'GET') return withCors(await handleGetLive(env, slug, request), request);
    if (method === 'PUT') return withCors(await handlePutLive(request, env, slug), request);
    if (method === 'DELETE') return withCors(await handleDeleteLive(request, env, slug), request);
    return withCors(new Response('Method not allowed', { status: 405 }), request);
  }

  // PUT/DELETE/GET /leaderboards/:slug
  const lbMatch = path.match(/^\/leaderboards\/([^/]+)$/);
  if (lbMatch) {
    const slug = lbMatch[1];
    if (method === 'GET') return withCors(await handleGetLeaderboard(env, slug, request), request);
    if (method === 'PUT') return withCors(await handlePublishLeaderboard(request, env, slug), request);
    if (method === 'DELETE') return withCors(await handleDeleteLeaderboard(request, env, slug), request);
    return withCors(new Response('Method not allowed', { status: 405 }), request);
  }

  return withCors(new Response('Not found', { status: 404 }), request);
}
