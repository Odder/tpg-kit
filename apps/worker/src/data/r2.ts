// The site's R2 data (D68): what lives in the bucket under data/, and how the routes turn a path's
// segment into a key. The other prefixes are csvs/, leaderboards/ and backups/<id>/.
//
//   data/aliases.json                       the alias map, without its ids (routes/aliases.ts)
//   data/seasons/<id>.json                  a season's file (data/seasons.ts, seasons/get.ts's KML)
//   data/seasons/<id>/files.json            its downloads' list
//   data/seasons/<id>/files/<name>          each download
//   data/tournaments/<slug>.json            a tournament's snapshot (data/tournaments.ts)
//   data/worldcup/config.json               the World Cup's config (data/worldcup.ts)
//
// Every read goes through the Worker: the bucket has no public access. A segment is decoded
// (the client encodes each id, as the mock decodes it) and must then be a plain name: never a path,
// so no route reaches another prefix's object, data/aliases.json above all (it's for signed-in
// callers only, GET /aliases).

/** An id or slug: letters, digits, `_` and `-`, starting with a letter or digit. */
const ID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;
/** A download's file name: the same, and dots (`rounds.csv`, `README.md`). */
const FILE_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

/** The path segment decoded, or null when it doesn't decode. */
function decoded(segment: string): string | null {
  try {
    return decodeURIComponent(segment);
  } catch {
    return null;
  }
}

/** A season id or tournament slug from its path segment, or null when it can't be one. */
export function seasonIdOf(segment: string): string | null {
  const id = decoded(segment);
  return id !== null && ID_RE.test(id) ? id : null;
}

/** A tournament slug: the same rule. */
export const slugOf = seasonIdOf;

/** A download's name from its path segment, or null when it can't be one. */
export function fileNameOf(segment: string): string | null {
  const name = decoded(segment);
  return name !== null && FILE_RE.test(name) ? name : null;
}

export const seasonKey = (id: string): string => `data/seasons/${id}.json`;
export const seasonFilesKey = (id: string): string => `data/seasons/${id}/files.json`;
export const seasonFilesPrefix = (id: string): string => `data/seasons/${id}/files/`;
export const tournamentKey = (slug: string): string => `data/tournaments/${slug}.json`;
export const WORLDCUP_KEY = 'data/worldcup/config.json';

/** Like the other name-bearing answers (the client README's "The R2 routes"). */
export const NO_STORE = { 'Cache-Control': 'no-store, max-age=0' };

/** The bucket has nothing there (or the segment can't name anything). */
export const notFound = (): Response => new Response('Not found', { status: 404 });

/** A stored JSON object, as stored: public (D42), no-store. */
export function storedJson(obj: R2ObjectBody): Response {
  return new Response(obj.body, { status: 200, headers: { 'Content-Type': 'application/json', ...NO_STORE } });
}
