import { describe, expect, it } from 'vitest';
import type { Point } from '@tpg-kit/geo';
import { formatOccurrence } from './game-registry';
import { parseImport } from './import';
import { spotOccurrences, spotsFrom, syncWithTracker } from './player-link';
import { groupRoundsByServer, isTrackerColumn, roundsFromCells, trackerRoundsOf, withTrackerRounds } from './tracker-rounds';
import { openWorking, toPoints } from './working';
import type { Dataset } from './types';

const occ = (round: string, server = 'CG') => ({ type: 'tracker' as const, game: 'Team TPG', season: '2', round, server });
const tp = (lat: number, lng: number, ...uses: ReturnType<typeof occ>[]): Point => ({ lat, lng, occurrences: uses });

function linkedPoints(tracker: Point[]): Point[] {
  const p = parseImport('name,lat,lng\nBridge,59.32930,18.06860');
  const ds: Dataset = { id: 'd', name: 'Mine', headers: p.headers, cols: p.cols, roles: p.roles, createdAt: 1, modifiedAt: 1 };
  const w = openWorking(ds);
  syncWithTracker(w, tracker, new Set());
  return toPoints(w);
}

describe('tracker rounds on dataset points', () => {
  const tracker = [tp(59.3293, 18.0686, occ('1'), occ('4')), tp(59.32931, 18.0686, occ('4', 'US'))];

  it('a linked row reads the tracker’s own rounds, servers and all', () => {
    const [p] = withTrackerRounds(linkedPoints(tracker), spotOccurrences(tracker));
    expect(p.occurrences).toEqual([occ('1'), occ('4'), occ('4', 'US')]);
  });

  it('without the tracker, the rounds come back from the cell as written', () => {
    const [p] = withTrackerRounds(linkedPoints(tracker));
    expect(p.occurrences?.map(formatOccurrence)).toEqual(['Team TPG — S2 R1', 'Team TPG — S2 R4']);
  });

  it('the cell still lists a round played on two servers once', () => {
    expect(spotsFrom(tracker)[0].rounds).toBe('Team TPG — S2 R1; Team TPG — S2 R4');
  });

  it('leaves points without rounds, and points that already have them, alone', () => {
    const plain: Point = { lat: 1, lng: 2, metadata: { photo: 'a.jpg' } };
    const own: Point = { lat: 1, lng: 2, occurrences: [occ('9')], metadata: { 'tracker rounds': 'x' } };
    expect(withTrackerRounds([plain, own])).toEqual([plain, own]);
    expect(trackerRoundsOf(own)).toEqual([occ('9')]);
  });

  it('groups rounds per server, Official TPG first', () => {
    const groups = groupRoundsByServer([occ('1', 'US'), occ('2'), occ('3', 'Official TPG API'), occ('4')]);
    expect(groups.map((g) => [g.label, g.rounds.length, g.headless])).toEqual([
      ['Official TPG', 1, false],
      ['CG', 2, false],
      ['US', 1, false],
    ]);
  });

  it('a lone serverless group goes without a heading, but not beside a named one', () => {
    const fromCell = roundsFromCells('', 'Team TPG — S2 R1; Team TPG — S2 R4');
    expect(groupRoundsByServer(fromCell)).toEqual([{ label: 'Other', isOfficial: false, headless: true, rounds: ['Team TPG — S2 R1', 'Team TPG — S2 R4'] }]);
    expect(groupRoundsByServer([...fromCell, occ('9')]).map((g) => [g.label, g.headless])).toEqual([
      ['CG', false],
      ['Other', false],
    ]);
  });

  it('hides only the tracker’s bookkeeping columns', () => {
    expect(isTrackerColumn('tracker rounds', 'Team TPG — S2 R1')).toBe(true);
    expect(isTrackerColumn('Tracker', '59.32930,18.06860')).toBe(true);
    expect(isTrackerColumn('tracker', 'my own notes')).toBe(false);
    expect(isTrackerColumn('photo', 'a.jpg')).toBe(false);
  });
});
