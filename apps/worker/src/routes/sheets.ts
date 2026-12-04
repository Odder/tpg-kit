// CORS passthrough for public Google Sheets CSV exports (the official per-season
// TPG leaderboards). The export endpoint serves a 307 → googleusercontent.com;
// we follow it server-side and hand back the CSV so the browser never has to.
//
// Allow-listed sheet ids only — this must never become an open proxy.

const ALLOWED_SHEETS = new Set([
  '10Nl4fx0r5DcOChLdxJt7w2VSvqquLbQUbnpFU0jt0Uw', // World TPG — current season
  '1fv7PsYWesrr-3r07mS-Db29-v930oUMGCS9V9wAldmI', // World TPG — archive seasons
]);

export async function handleSheetsProxy(sheetId: string, gid: string): Promise<Response> {
  if (!ALLOWED_SHEETS.has(sheetId) || !/^\d+$/.test(gid)) {
    return new Response('Not found', { status: 404 });
  }

  const url = `https://docs.google.com/spreadsheets/d/${sheetId}/export?format=csv&gid=${gid}`;
  let upstream: Response;
  try {
    upstream = await fetch(url, { headers: { Accept: 'text/csv' }, redirect: 'follow' });
  } catch {
    return new Response('Upstream fetch failed', { status: 502 });
  }

  const body = await upstream.text();
  return new Response(body, {
    status: upstream.status,
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      // Leaderboards refresh every few days — a short cache is plenty.
      'Cache-Control': 'public, max-age=300',
    },
  });
}
