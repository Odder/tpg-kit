import { describe, it, expect } from 'vitest';
import { toGeneratedTargets } from './generated-targets';
import type { Coordinate } from '@tpg-kit/geo';

// The TargetCard's entry. @tpg-kit/widgets owns it, and a core package can't import ui/, so the
// test keeps its shape here.
interface TargetEntry {
  id: string;
  input: string; // raw input string
  coord: Coordinate | null; // parsed coordinate
  lineEndInput: string; // line end input (used in line mode)
  lineEnd: Coordinate | null;
}

/** A valid target entry, as the TargetCard holds it once a coordinate parses. */
function entry(coord: Coordinate, lineEnd: Coordinate | null = null): TargetEntry & { coord: Coordinate } {
  return {
    id: `t-${coord.lat}-${coord.lng}`,
    input: `${coord.lat}, ${coord.lng}`,
    coord,
    lineEndInput: lineEnd ? `${lineEnd.lat}, ${lineEnd.lng}` : '',
    lineEnd,
  };
}

const A = { lat: 55.6761, lng: 12.5683 };
const B = { lat: 59.3293, lng: 18.0686 };

describe('toGeneratedTargets', () => {
  it('carries a hand-entered target through unchanged', () => {
    expect(toGeneratedTargets([entry(A)], 'point', 500)).toEqual([{ coord: A }]);
  });

  it('keeps the line end in line mode', () => {
    expect(toGeneratedTargets([entry(A, B)], 'line', 500)).toEqual([{ coord: A, lineEnd: B }]);
  });

  it('drops a line end left over from an earlier mode', () => {
    expect(toGeneratedTargets([entry(A, B)], 'point', 500)).toEqual([{ coord: A }]);
  });

  it('gives circle targets the shared radius', () => {
    expect(toGeneratedTargets([entry(A), entry(B)], 'circle', 25)).toEqual([
      { coord: A, radius: 25 },
      { coord: B, radius: 25 },
    ]);
  });

  it('has no targets when the card is empty', () => {
    expect(toGeneratedTargets([], 'point', 500)).toEqual([]);
  });
});
