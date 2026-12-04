// The dataset store's tests, with the helpers they use: a moved order is what gets saved, a dataset
// round-trips with its positions, and a save is a snapshot. The rest of the working dataset's tests
// are @tpg-kit/import's.
import { describe, expect, it } from 'vitest';
import { deleteRows, moveRow, openWorking, parseImport, placedCount, toPoints, type Dataset } from '@tpg-kit/import';
import { loadDataset, saveDataset } from './store';

function dataset(csv: string): Dataset {
  const p = parseImport(csv);
  return { id: 'd1', name: 'Test', headers: p.headers, cols: p.cols, roles: p.roles, createdAt: 1, modifiedAt: 1 };
}

const CSV = `name,lat,lng,photo\nA,48.1,2.1,a.jpg\nB,41.9,12.5,b.jpg\nC,52.5,13.4,\nD,,,\nE,48.1,2.1,e.jpg`;

describe('working dataset', () => {
  it('a moved order is what gets saved', async () => {
    const w = openWorking(dataset(CSV));
    moveRow(w, 2, 0);
    await saveDataset(w.ds, placedCount(w), { lat: w.lat, lng: w.lng });
    const loaded = (await loadDataset('d1'))!;
    const back = openWorking(loaded.ds, loaded.lat, loaded.lng);
    expect(back.ds.cols[0].join('')).toBe('CABDE');
    expect(back.lat[0]).toBe(52.5);
    expect(back.reordered).toBeUndefined(); // reopened in saved order: ascending ids again
    expect(toPoints(back).map((p) => p.description)).toEqual(['C', 'A', 'B', 'E']);
  });
});

describe('store', () => {
  it('round-trips a dataset with its positions', async () => {
    const w = openWorking(dataset(CSV));
    expect(await saveDataset(w.ds, placedCount(w), { lat: w.lat, lng: w.lng })).toBe(true);
    const loaded = await loadDataset('d1');
    expect(loaded?.ds.cols).toEqual(w.ds.cols);
    expect(loaded?.ds.roles).toEqual(w.ds.roles);
    expect(Array.from(loaded!.lat!)).toEqual(w.lat);
  });

  it('a save is a snapshot — edits during it do not tear the stored table', async () => {
    const w = openWorking(dataset(CSV));
    const pending = saveDataset(w.ds, placedCount(w));
    deleteRows(w, [0, 1]);
    await pending;
    const loaded = await loadDataset('d1');
    expect(loaded?.ds.cols[0]).toEqual(['A', 'B', 'C', 'D', 'E']);
  });
});
