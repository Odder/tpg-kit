// Every route of the Worker as a concrete request path, in router.ts's order, with the mock world's
// ids filled in, so a request reaches real objects (a write the gate let through would change them).
// The read-only test runs each one with every method; the router's equivalence test reads them too.

import { CAST, MOCK_BACKUP, MOCK_CONTRACT_CODE, MOCK_SEASON, MOCK_SHORT_CODE, MOCK_TOURNAMENT } from '@tpg-kit/client/mock';

/** [route, a path that matches it]. */
export const ROUTE_PATHS: [string, string][] = [
  ['POST /auth/refresh', '/auth/refresh'],
  ['GET /me', '/me'],
  ['GET /aliases', '/aliases'],
  ['GET /csvs', '/csvs'],
  ['POST /s', '/s'],
  ['GET /s/:code', `/s/${MOCK_SHORT_CODE}`],
  ['POST /fairdraw', '/fairdraw'],
  ['GET /fairdraw/:code', `/fairdraw/${MOCK_CONTRACT_CODE}`],
  ['GET /official/*', '/official/games'],
  ['GET /sheets/:sheetId/:gid', '/sheets/sheet-a1/0'],
  ['PUT|PATCH|DELETE /csvs/me', '/csvs/me'],
  ['GET /csvs/:id/meta', `/csvs/${CAST.owner.id}/meta`],
  ['GET /csvs/:id', `/csvs/${CAST.owner.id}`],
  ['GET /backups/me/contexts', '/backups/me/contexts'],
  ['GET|PUT|DELETE /backups/me/contexts/:ctx', `/backups/me/contexts/${MOCK_BACKUP.manifest.contextId}`],
  ['HEAD|GET|PUT /backups/me/blobs/:hash', `/backups/me/blobs/${MOCK_BACKUP.blobHash}`],
  ['GET /seasons/:id.kml', `/seasons/${MOCK_SEASON.id}.kml`],
  ['GET /tournaments/:slug.json', `/tournaments/${MOCK_TOURNAMENT.slug}.json`],
  ['GET /worldcup/config', '/worldcup/config'],
  ['GET /seasons/:id/files.json', `/seasons/${MOCK_SEASON.id}/files.json`],
  ['GET /seasons/:id/files/:name', `/seasons/${MOCK_SEASON.id}/files/rounds.csv`],
  ['GET /seasons/:id.json', `/seasons/${MOCK_SEASON.id}.json`],
  ['GET /games-directory', '/games-directory'],
  ['GET /admin/listing', '/admin/listing'],
  ['POST /admin/leaderboards/:slug/status', '/admin/leaderboards/spring-cup/status'],
  ['POST /admin/listing/:slug', '/admin/listing/spring-cup'],
  ['POST /leaderboards/:slug/listing', '/leaderboards/spring-cup/listing'],
  ['GET /leaderboards/:slug/meta', '/leaderboards/spring-cup/meta'],
  ['GET /leaderboards/:slug.kml', '/leaderboards/spring-cup.kml'],
  ['POST /leaderboards/:slug/rename', '/leaderboards/spring-cup/rename'],
  ['GET|PUT|DELETE /leaderboards/:slug/live', '/leaderboards/spring-cup/live'],
  ['GET|PUT|DELETE /leaderboards/:slug', '/leaderboards/spring-cup'],
  ['(no route)', '/no-such-route'],
];

export const METHODS = ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'] as const;
