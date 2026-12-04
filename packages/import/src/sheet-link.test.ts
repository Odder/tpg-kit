import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseImport } from './import';
import { carryRoles, fetchSheet, mergeSheet, newSheetSource, prepareRefresh, rowSheetKey, sheetRows, sheetTitleFrom } from './sheet-link';
import type { Dataset } from './types';
import { appendRows, deleteRows, indexOfId, openWorking, positionChanges, setCells, type Working } from './working';

const URL_ = 'https://docs.google.com/spreadsheets/d/abc123/edit#gid=7';

function answer(body: string, init: { status?: number; type?: string } = {}) {
  return vi.fn(async () => new Response(body, { status: init.status ?? 200, headers: { 'content-type': init.type ?? 'text/csv; charset=utf-8' } }));
}

afterEach(() => vi.unstubAllGlobals());

/** What importing a sheet does: the table as read, then the first merge marks it. */
function link(csv: string): Working {
  const p = parseImport(csv);
  const ds: Dataset = {
    id: 'sheet1',
    name: 'My TPG pictures',
    headers: p.headers,
    cols: p.cols,
    roles: p.roles,
    createdAt: 1,
    modifiedAt: 1,
    sheet: newSheetSource(URL_),
  };
  const w = openWorking(ds);
  mergeSheet(w, prepareRefresh(csv, w.ds.headers, w.ds.roles), w.ds.sheet!);
  return w;
}

const refresh = (w: Working, csv: string) => mergeSheet(w, prepareRefresh(csv, w.ds.headers, w.ds.roles), w.ds.sheet!);
const col = (w: Working, header: string) => w.ds.headers.indexOf(header);
const names = (w: Working) => w.ds.cols[col(w, 'Name')].slice();
const rowOf = (w: Working, name: string) => names(w).indexOf(name);
const edit = (w: Working, name: string, header: string, value: string) => setCells(w, [{ id: w.ids[rowOf(w, name)], c: col(w, header), value }]);

const SHEET = 'Name,Country,Lat,Lng\nEiffel,France,48.8584,2.2945\nColosseum,Italy,41.8902,12.4922\nBig Ben,UK,51.5007,-0.1246';

describe('reading a sheet', () => {
  it('asks Google for the tab’s CSV export', async () => {
    const fetchMock = answer('a,b\n1,2');
    expect((await fetchSheet(URL_, fetchMock)).text).toBe('a,b\n1,2');
    expect(String((fetchMock.mock.calls[0] as unknown[])[0])).toBe('https://docs.google.com/spreadsheets/d/abc123/export?format=csv&gid=7');
  });

  it('reads the first tab of a plain share link, never a tab 0 it may not have', async () => {
    const fetchMock = answer('a,b\n1,2');
    await fetchSheet('https://docs.google.com/spreadsheets/d/abc123/edit?usp=sharing', fetchMock);
    expect(String((fetchMock.mock.calls[0] as unknown[])[0])).toBe('https://docs.google.com/spreadsheets/d/abc123/export?format=csv');
  });

  it('turns every failure into something a person can fix', async () => {
    await expect(fetchSheet('https://example.com/sheet', answer(''))).rejects.toThrow(/doesn't look like a Google Sheets link/);
    await expect(
      fetchSheet(
        URL_,
        vi.fn(async () => {
          throw new TypeError('Failed to fetch');
        }),
      ),
    ).rejects.toThrow(/Anyone with the link/);
    await expect(fetchSheet(URL_, answer('<html>sign in</html>', { type: 'text/html' }))).rejects.toThrow(/isn't shared publicly/);
    await expect(fetchSheet(URL_, answer('', { status: 404, type: 'text/html' }))).rejects.toThrow(/no sheet at that link/);
    await expect(fetchSheet(URL_, answer('<html></html>', { status: 400, type: 'text/html' }))).rejects.toThrow(/tab the sheet doesn't have anymore/);
  });

  it('names the dataset after the sheet, dropping a default tab name', () => {
    // What Google actually sends: an ASCII fallback, then the real name.
    const google = `attachment; filename="TPGTrackers-Sheet1.csv"; filename*=UTF-8''TPG%20Trackers%20-%20Sheet1.csv`;
    expect(sheetTitleFrom(google)).toBe('TPG Trackers');
    expect(sheetTitleFrom('attachment; filename="Pictures - Europe.csv"')).toBe('Pictures - Europe');
    expect(sheetTitleFrom(`attachment; filename*=UTF-8''aug29out%20-%20aug29out.csv`)).toBe('aug29out');
    expect(sheetTitleFrom(`attachment; filename*=UTF-8''Mine%20billeder%20-%20Ark1.csv`)).toBe('Mine billeder');
    expect(sheetTitleFrom(null)).toBeNull();
  });
});

describe('carrying column roles across a refresh', () => {
  const before = parseImport('Name,Country,Lat,Lng\nEiffel,France,48.85,2.29');
  // The user said: the title is Country, not Name.
  const chosen = { ...before.roles, name: 1 };

  it('follows a column by name when the sheet reorders its columns', () => {
    const next = parseImport('Lat,Lng,Country,Name,Photo\n48.85,2.29,France,Eiffel,e.jpg');
    expect(carryRoles(before.headers, chosen, next)).toEqual({ lat: 0, lng: 1, coord: null, name: 2 });
  });

  it('keeps "no title" a choice, not a gap to fill', () => {
    const next = parseImport('Name,Lat,Lng\nEiffel,48.85,2.29');
    expect(carryRoles(before.headers, { ...before.roles, name: null }, next).name).toBeNull();
  });

  it('falls back to what the importer sees when a chosen column is gone', () => {
    const next = parseImport('Title,Latitude,Longitude\nEiffel,48.85,2.29');
    const roles = carryRoles(before.headers, chosen, next);
    expect([roles.lat, roles.lng, roles.name]).toEqual([1, 2, next.roles.name]);
  });

  it('never ends up with both a coordinate column and a lat/lng pair', () => {
    const was = parseImport('Name,Coordinates\nEiffel,"48.85, 2.29"');
    const next = parseImport('Name,Coordinates,Lat,Lng\nEiffel,"48.85, 2.29",48.85,2.29');
    const roles = carryRoles(was.headers, was.roles, next);
    expect([roles.coord, roles.lat, roles.lng]).toEqual([1, null, null]);
  });
});

describe('linking a sheet', () => {
  it('keeps only rows with a location, keyed by spot (two on one spot stay two)', () => {
    const rows = sheetRows(parseImport('Name,Lat,Lng\nA,48.85,2.29\n,,\nnote,,\nB,48.85,2.29'));
    expect(rows.map((r) => r.key)).toEqual(['48.85000,2.29000', '48.85000,2.29000#2']);
  });

  it('marks every row from the sheet and leaves out its stray cells', () => {
    // Stray cells in a text column, as in a real sheet.
    const w = link(`${SHEET}\n,7.2,,\n,Innsbruck,,`);
    expect(names(w)).toEqual(['Eiffel', 'Colosseum', 'Big Ben']);
    expect(w.ds.headers).toContain('sheet');
    expect(rowSheetKey(w, 0)).toBe('48.85840,2.29450');
    expect(Object.keys(w.ds.sheet!.base.rows)).toHaveLength(3);
  });

  it('keeps the rows when nothing has a location yet — they’re what the columns get fixed with', () => {
    const w = link('Place,Where\nEiffel,somewhere\nColosseum,elsewhere');
    expect(w.ids).toHaveLength(2);
    expect(w.ds.headers).not.toContain('sheet');
  });
});

describe('refreshing from the sheet', () => {
  it('adds new sheet rows, removes dropped ones and follows edits', () => {
    const w = link(SHEET);
    const out = refresh(w, 'Name,Country,Lat,Lng\nEiffel,Frankrig,48.8584,2.2945\nColosseum,Italy,41.8902,12.4922\nSagrada,Spain,41.4036,2.1744');
    expect(names(w)).toEqual(['Eiffel', 'Colosseum', 'Sagrada']);
    expect(w.ds.cols[col(w, 'Country')][0]).toBe('Frankrig');
    expect([out.added, out.updated, out.removed, out.changed]).toEqual([1, 1, 1, true]);
  });

  it('keeps every cell you changed here, and follows the sheet in the rest', () => {
    const w = link(SHEET);
    edit(w, 'Eiffel', 'Name', 'Tour Eiffel');
    refresh(w, 'Name,Country,Lat,Lng\nEiffel Tower,France (FR),48.8584,2.2945\nColosseum,Italy,41.8902,12.4922\nBig Ben,UK,51.5007,-0.1246');
    const r = rowOf(w, 'Tour Eiffel');
    expect(r).not.toBe(-1); // your name won over the sheet's rename
    expect(w.ds.cols[col(w, 'Country')][r]).toBe('France (FR)'); // the cell you didn't touch followed
  });

  it('never brings back a sheet row you deleted', () => {
    const w = link(SHEET);
    const r = rowOf(w, 'Colosseum');
    w.ds.sheet!.hidden.push(rowSheetKey(w, r));
    deleteRows(w, [w.ids[r]]);
    const out = refresh(w, SHEET);
    expect(names(w)).toEqual(['Eiffel', 'Big Ben']);
    expect(out.changed).toBe(false);
  });

  it('never touches your own rows', () => {
    const w = link(SHEET);
    const [id] = appendRows(w, 1);
    setCells(w, [...positionChanges(w, id, 35.6586, 139.7454), { id, c: col(w, 'Name'), value: 'Tokyo Tower' }]);
    refresh(w, 'Name,Country,Lat,Lng\nEiffel,France,48.8584,2.2945');
    expect(names(w)).toEqual(['Eiffel', 'Tokyo Tower']);
    expect(rowSheetKey(w, indexOfId(w, id))).toBe('');
  });

  it('a new sheet row on one of your spots becomes that row — your name, blanks filled from the sheet', () => {
    const w = link(SHEET);
    const [id] = appendRows(w, 1);
    setCells(w, [...positionChanges(w, id, 35.6586, 139.7454), { id, c: col(w, 'Name'), value: 'My Tokyo' }]);
    const out = refresh(w, `${SHEET}\nTokyo Tower,Japan,35.6586,139.7454`);
    const r = indexOfId(w, id);
    expect(out.adopted).toBe(1);
    expect(w.ids).toHaveLength(4); // no duplicate
    expect(w.ds.cols[col(w, 'Name')][r]).toBe('My Tokyo');
    expect(w.ds.cols[col(w, 'Country')][r]).toBe('Japan');
    expect(rowSheetKey(w, r)).toBe('35.65860,139.74540');
  });

  it('keeps a row the sheet dropped if you’d edited it — now as yours', () => {
    const w = link(SHEET);
    edit(w, 'Big Ben', 'Country', 'England');
    const out = refresh(w, 'Name,Country,Lat,Lng\nEiffel,France,48.8584,2.2945\nColosseum,Italy,41.8902,12.4922');
    expect(out.released).toBe(1);
    expect(names(w)).toContain('Big Ben');
    expect(rowSheetKey(w, rowOf(w, 'Big Ben'))).toBe('');
  });

  it('brings in a column the sheet gained', () => {
    const w = link(SHEET);
    refresh(w, 'Name,Country,Lat,Lng,Photo\nEiffel,France,48.8584,2.2945,e.jpg\nColosseum,Italy,41.8902,12.4922,\nBig Ben,UK,51.5007,-0.1246,b.jpg');
    expect(w.ds.cols[col(w, 'Photo')]).toEqual(['e.jpg', '', 'b.jpg']);
  });

  it('a re-read of the same sheet changes nothing', () => {
    const w = link(SHEET);
    const before = JSON.stringify(w.ds.cols);
    const out = refresh(w, SHEET);
    expect(out.changed).toBe(false);
    expect(JSON.stringify(w.ds.cols)).toBe(before);
  });

  it('undo puts the table and the link back exactly', () => {
    const w = link(SHEET);
    edit(w, 'Eiffel', 'Name', 'Tour Eiffel');
    const cols = JSON.stringify(w.ds.cols);
    const headers = [...w.ds.headers];
    const base = JSON.stringify(w.ds.sheet!.base);
    const out = refresh(w, 'Name,Country,Lat,Lng,Photo\nEiffel,France,48.8584,2.2945,e.jpg\nSagrada,Spain,41.4036,2.1744,s.jpg');
    out.undo();
    expect(JSON.stringify(w.ds.cols)).toBe(cols);
    expect(w.ds.headers).toEqual(headers);
    expect(JSON.stringify(w.ds.sheet!.base)).toBe(base);
  });

  it('matches a sheet without a header row by column position', () => {
    const csv = '40.3631,115.9770,Badaling,Denmark\n30.2834,120.1523,Hangzhou,Sweden';
    const w = link(csv);
    const out = refresh(w, `${csv}\n31.2304,121.4737,Shanghai,Norway`);
    expect([out.added, out.updated, out.removed]).toEqual([1, 0, 0]);
    expect(w.ids).toHaveLength(3);
  });
});
