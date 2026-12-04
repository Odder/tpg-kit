import { describe, expect, it } from 'vitest';
import { parseImport } from './import';
import type { Dataset } from './types';
import {
  appendRows,
  deleteRows,
  duplicates,
  indexOfId,
  moveRow,
  openWorking,
  placedCount,
  pointAt,
  positionChanges,
  restoreRows,
  setCells,
  setRoles,
  toPoints,
} from './working';

function dataset(csv: string): Dataset {
  const p = parseImport(csv);
  return { id: 'd1', name: 'Test', headers: p.headers, cols: p.cols, roles: p.roles, createdAt: 1, modifiedAt: 1 };
}

const CSV = `name,lat,lng,photo\nA,48.1,2.1,a.jpg\nB,41.9,12.5,b.jpg\nC,52.5,13.4,\nD,,,\nE,48.1,2.1,e.jpg`;

describe('working dataset', () => {
  it('derives positions and points', () => {
    const w = openWorking(dataset(CSV));
    expect(placedCount(w)).toBe(4);
    expect(pointAt(w, 0)).toEqual({ lat: 48.1, lng: 2.1, description: 'A', metadata: { photo: 'a.jpg' } });
    expect(toPoints(w).map((p) => p.description)).toEqual(['A', 'B', 'C', 'E']);
  });

  it('reads a name on one line, keeping the cell as it came in', () => {
    const w = openWorking(dataset('name,lat,lng\n"Old\n  Mill",48.1,2.1\n"Pier\r\n",41.9,12.5'));
    expect(toPoints(w).map((p) => p.description)).toEqual(['Old Mill', 'Pier']);
    expect(w.ds.cols[0][0]).toBe('Old\n  Mill');
  });

  it('setCells returns the right map patch and undoes cleanly', () => {
    const w = openWorking(dataset(CSV));
    // move B, place D, unplace C
    const { before, patch } = setCells(w, [
      { id: 1, c: 1, value: '40' },
      { id: 3, c: 1, value: '10' },
      { id: 3, c: 2, value: '20' },
      { id: 2, c: 1, value: '' },
    ]);
    expect(patch).toEqual({ update: [1], add: [3], remove: [2] });
    expect(w.lat[1]).toBe(40);
    const undo = setCells(w, before);
    expect(undo.patch).toEqual({ update: [1], remove: [3], add: [2] });
    expect(w.ds.cols[1]).toEqual(['48.1', '41.9', '52.5', '', '48.1']);
  });

  it('delete + restore keeps ids stable (single and bulk paths)', () => {
    for (const bulk of [false, true]) {
      const n = bulk ? 100 : 5;
      const rows = Array.from({ length: n }, (_, i) => `P${i},${(i % 80) + 0.5},${i % 170}.5`).join('\n');
      const w = openWorking(dataset(`name,lat,lng\n${rows}`));
      const snapshot = JSON.stringify(w.ds.cols);
      const victims = bulk ? Array.from({ length: 40 }, (_, i) => i * 2 + 1) : [0, 3];
      const { removed, patch } = deleteRows(w, victims);
      expect(patch.remove).toEqual(victims);
      expect(w.ids.length).toBe(n - victims.length);
      expect(indexOfId(w, victims[0])).toBe(-1);
      expect(w.ids.every((id, i) => i === 0 || id > w.ids[i - 1])).toBe(true);
      const back = restoreRows(w, removed);
      expect(back.add).toEqual(victims);
      expect(JSON.stringify(w.ds.cols)).toBe(snapshot);
      expect(w.ids).toEqual(Array.from({ length: n }, (_, i) => i));
    }
  });

  it('moves a row with its id, then keeps finding rows through later edits', () => {
    const w = openWorking(dataset(CSV));
    const names = () => w.ds.cols[0].join('');
    expect(moveRow(w, 4, 0)).toBe(4); // E to the top
    expect(names()).toBe('EABCD');
    expect(w.ids).toEqual([4, 0, 1, 2, 3]);
    expect(w.lat[0]).toBe(48.1);
    expect(moveRow(w, 0, 3)).toBe(1); // A below C
    expect(names()).toBe('EBCAD');
    // ids are no longer ascending — lookups must still land on the right row
    for (const id of [0, 1, 2, 3, 4]) expect(w.ds.cols[0][indexOfId(w, id)]).toBe('ABCDE'[id]);
    setCells(w, [{ id: 0, c: 0, value: 'A2' }]);
    expect(w.ds.cols[0][3]).toBe('A2');
    // structural edits invalidate the lookup
    const { removed } = deleteRows(w, [2]);
    expect(indexOfId(w, 3)).toBe(3);
    const [fresh] = appendRows(w, 1);
    expect(indexOfId(w, fresh)).toBe(4);
    deleteRows(w, [fresh]);
    restoreRows(w, removed);
    expect(indexOfId(w, 3)).toBe(4);
    // undo is a move back to where it came from
    moveRow(w, 0, 1);
    expect(names()).toBe('EA2BCD');
    // out-of-range targets clamp; unknown ids are a no-op
    expect(moveRow(w, 3, 99)).toBe(4);
    expect(w.ds.cols[0][4]).toBe('D');
    expect(moveRow(w, 42, 0)).toBe(-1);
  });

  it('appends rows with fresh ids and writes positions in the file’s own format', () => {
    const w = openWorking(dataset(`Name,Coordinates\nA,"48.1, 2.1"`));
    expect(w.ds.roles.coord).toBe(1);
    const [id] = appendRows(w, 1);
    expect(id).toBe(1);
    const { patch } = setCells(w, positionChanges(w, id, 12.3456789, -45.6));
    expect(patch).toEqual({ add: [1] });
    expect(w.ds.cols[1][1]).toBe('12.345679, -45.6');
  });

  it('adds position columns when a dataset has none', () => {
    const w = openWorking(dataset(`name,city\nA,Paris`));
    const changes = positionChanges(w, 0, 1, 2);
    expect(w.ds.headers).toEqual(['name', 'city', 'latitude', 'longitude']);
    setCells(w, changes);
    expect(placedCount(w)).toBe(1);
  });

  it('roles can be reassigned without losing data', () => {
    const w = openWorking(dataset(CSV));
    setRoles(w, { ...w.ds.roles, lat: w.ds.roles.lng, lng: w.ds.roles.lat });
    expect(w.lat[1]).toBe(12.5);
    expect(w.lng[1]).toBe(41.9);
  });

  it('finds duplicates within ~1 m', () => {
    const w = openWorking(dataset(CSV));
    const d = duplicates(w);
    expect(d.extras).toEqual([4]);
    expect([...d.members].sort()).toEqual([0, 4]);
  });
});
