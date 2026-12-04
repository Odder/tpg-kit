import { describe, expect, it } from 'vitest';
import type { Point } from '@tpg-kit/geo';
import { parseImport } from './import';
import { KEY_HEADER, ROUNDS_HEADER, spotsFrom, syncWithTracker } from './player-link';
import { openWorking, deleteRows } from './working';
import type { Dataset } from './types';

const occ = (game: string, round: string) => ({ type: 'tracker' as const, game, season: '1', round });
const tp = (lat: number, lng: number, ...rounds: string[]): Point => ({ lat, lng, occurrences: rounds.map((r) => occ('Scandi TPG', r)) });

function working(csv: string) {
  const p = parseImport(csv);
  const ds: Dataset = { id: 'd', name: 'Mine', headers: p.headers, cols: p.cols, roles: p.roles, createdAt: 1, modifiedAt: 1 };
  return openWorking(ds);
}
const col = (w: ReturnType<typeof working>, h: string) => w.ds.cols[w.ds.headers.indexOf(h)];

// 1 m of latitude ≈ 0.000009°
const MINE = `name,lat,lng,photo\nStockholm bridge,59.32930,18.06860,a.jpg\nOslo opera,59.90750,10.75320,b.jpg\nNot submitted yet,60.39130,5.32210,c.jpg`;

describe('tracker spots', () => {
  it('collapses points within 2 m into one spot and keeps every round', () => {
    const spots = spotsFrom([
      tp(59.3293, 18.0686, '3'),
      tp(59.32931, 18.0686, '7'), // 1.1 m: same spot
      tp(59.32933, 18.0686, '9'), // 3.3 m: a different spot
    ]);
    expect(spots).toHaveLength(2);
    expect(spots[0].rounds).toBe('Scandi TPG — S1 R3; Scandi TPG — S1 R7');
  });
});

describe('syncWithTracker', () => {
  it('merges the same spot, adds new tracker spots, never touches your columns', () => {
    const w = working(MINE);
    const out = syncWithTracker(
      w,
      [tp(59.32931, 18.06861, '3'), tp(59.9075, 10.7532, '5'), tp(55.6761, 12.5683, '8')], // Stockholm ≈1.3 m off
      new Set(),
    );
    expect(out).toMatchObject({ yoursInTracker: 2, newlyMatched: 2, added: 1, released: 0, changed: true });
    expect(w.ids.length).toBe(4);
    expect(col(w, 'name')).toEqual(['Stockholm bridge', 'Oslo opera', 'Not submitted yet', '']);
    expect(col(w, 'photo')).toEqual(['a.jpg', 'b.jpg', 'c.jpg', '']);
    expect(col(w, KEY_HEADER)[2]).toBe(''); // yours, not in the tracker
    expect(col(w, KEY_HEADER)[3]).toBe('55.67610,12.56830');
    expect(col(w, ROUNDS_HEADER)[0]).toBe('Scandi TPG — S1 R3');
    expect(w.lat[3]).toBe(55.6761);
  });

  it('is idempotent: a second sync with the same tracker changes nothing', () => {
    const w = working(MINE);
    const tracker = [tp(59.3293, 18.0686, '3'), tp(55.6761, 12.5683, '8')];
    syncWithTracker(w, tracker, new Set());
    const modified = w.ds.modifiedAt;
    const again = syncWithTracker(w, tracker, new Set());
    expect(again.changed).toBe(false);
    expect(again.added).toBe(0);
    expect(w.ds.modifiedAt).toBe(modified);
  });

  it('follows the tracker: new rounds refresh, new spots appear, vanished spots only lose their marker', () => {
    const w = working(MINE);
    syncWithTracker(w, [tp(59.3293, 18.0686, '3'), tp(55.6761, 12.5683, '8')], new Set());
    const next = syncWithTracker(w, [tp(59.3293, 18.0686, '3', '12'), tp(60.3913, 5.3221, '14')], new Set());
    expect(next).toMatchObject({ added: 0, released: 1, newlyMatched: 1 });
    expect(col(w, ROUNDS_HEADER)[0]).toBe('Scandi TPG — S1 R3; Scandi TPG — S1 R12');
    expect(col(w, KEY_HEADER)[2]).toBe('60.39130,5.32210'); // "Not submitted yet" got submitted
    expect(col(w, KEY_HEADER)[3]).toBe(''); // Copenhagen left the tracker — row kept
    expect(w.ids.length).toBe(4);
  });

  it('a tracker spot you deleted stays deleted', () => {
    const w = working(MINE);
    const tracker = [tp(55.6761, 12.5683, '8')];
    syncWithTracker(w, tracker, new Set());
    const key = col(w, KEY_HEADER)[3];
    deleteRows(w, [w.ids[3]]);
    const again = syncWithTracker(w, tracker, new Set([key]));
    expect(again.added).toBe(0);
    expect(w.ids.length).toBe(3);
  });

  it('undo puts the table back exactly', () => {
    const w = working(MINE);
    const snapshot = JSON.stringify({ h: w.ds.headers, c: w.ds.cols });
    const out = syncWithTracker(w, [tp(59.3293, 18.0686, '3'), tp(55.6761, 12.5683, '8')], new Set());
    out.undo();
    expect(JSON.stringify({ h: w.ds.headers, c: w.ds.cols })).toBe(snapshot);
  });

  it('a point more than 2 m away is a different spot, not a match', () => {
    const w = working(`name,lat,lng\nmine,59.32930,18.06860`);
    const out = syncWithTracker(w, [tp(59.32933, 18.0686)], new Set()); // 3.3 m
    expect(out).toMatchObject({ yoursInTracker: 0, newlyMatched: 0, added: 1 });
    expect(col(w, KEY_HEADER)[0]).toBe('');
  });

  it('picks the nearest of two close rows', () => {
    const w = working(`name,lat,lng\nfar,59.329315,18.06860\nnear,59.329305,18.06860`); // 1.7 m and 0.6 m
    syncWithTracker(w, [tp(59.3293, 18.0686)], new Set());
    expect(col(w, KEY_HEADER)).toEqual(['', '59.32930,18.06860']);
  });

  it('two spots can’t both claim one row', () => {
    const w = working(`name,lat,lng\nmine,59.32930,18.06860`);
    // each 1.9 m from the row, 3.8 m from each other: two spots; the row takes one, the other is added
    const out = syncWithTracker(w, [tp(59.329283, 18.0686, '1'), tp(59.329317, 18.0686, '2')], new Set());
    expect(out).toMatchObject({ yoursInTracker: 1, added: 1 });
  });
});
