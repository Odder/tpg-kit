// The refreshSavedFromSheet tests, with the helpers they use. The rest of the sheet link's tests are
// @tpg-kit/import's. The fetch is the stubbed global: refreshSavedFromSheet reads globalThis.fetch
// at each call unless it's handed one.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mergeSheet, newSheetSource, openWorking, parseImport, placedCount, prepareRefresh, type Dataset, type Working } from '@tpg-kit/import';
import { refreshSavedFromSheet } from './sheet-refresh';
import { loadDataset, saveDataset } from './store';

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

const SHEET = 'Name,Country,Lat,Lng\nEiffel,France,48.8584,2.2945\nColosseum,Italy,41.8902,12.4922\nBig Ben,UK,51.5007,-0.1246';

describe('refreshing a saved dataset (My CSV, editor closed)', () => {
  async function seed() {
    const w = link(SHEET);
    w.ds.modifiedAt = 1;
    await saveDataset(w.ds, placedCount(w), { lat: w.lat, lng: w.lng });
  }

  it('saves the sheet’s changes and moves modifiedAt', async () => {
    await seed();
    vi.stubGlobal('fetch', answer(`${SHEET}\nSagrada,Spain,41.4036,2.1744`));
    expect(await refreshSavedFromSheet('sheet1')).toBe('changed');
    const back = (await loadDataset('sheet1'))!;
    expect(back.ds.cols[0]).toEqual(['Eiffel', 'Colosseum', 'Big Ben', 'Sagrada']);
    expect(back.ds.modifiedAt).toBeGreaterThan(1);
  });

  it('leaves modifiedAt alone when nothing changed, so nothing republishes', async () => {
    await seed();
    vi.stubGlobal('fetch', answer(SHEET));
    expect(await refreshSavedFromSheet('sheet1')).toBe('same');
    const back = (await loadDataset('sheet1'))!;
    expect(back.ds.modifiedAt).toBe(1);
    expect(back.ds.sheet!.readAt).toBeGreaterThan(1);
  });

  it('does nothing for a dataset that isn’t linked to a sheet', async () => {
    const p = parseImport('Name,Lat,Lng\nA,1,1');
    const w = openWorking({ id: 'plain', name: 'Plain', headers: p.headers, cols: p.cols, roles: p.roles, createdAt: 1, modifiedAt: 1 });
    await saveDataset(w.ds, placedCount(w));
    expect(await refreshSavedFromSheet('plain')).toBe('none');
  });
});
