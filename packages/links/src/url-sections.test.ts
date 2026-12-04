import { describe, expect, it } from 'vitest';
import { describeURLState, pickURLState } from './url-sections';
import { runURLSectionsScript } from './url-sections.golden.test-utils';
import type { URLState } from './url-state';

// The recording (url-sections.golden.test-utils.ts says how it's pinned).
const GOLDEN = {
  describe: [227, 'cfafjeakapicnnogojmmedcpmoclcfifmnaippbongjponclnphlconjmncnnnao'],
  pick: [3632, 'elekmdkdkgdbbpdomckeodmpepiiommnndhcmebedjcpmkgepgfcgnofchpjlgcl'],
};

const km = (n: number) => `${n} km`;
const names = (n: number) => Array.from({ length: n }, (_, i) => `player-${i}`);

describe('describeURLState', () => {
  it('describes nothing for an empty state', () => {
    expect(describeURLState({}, km)).toEqual([]);
  });

  it('lists the targets by type, one coordinate per line at 4 decimals', () => {
    expect(describeURLState({ targets: { type: 'p', entries: [[48.8584, 2.2945]] } }, km)).toEqual([
      { id: 'targets', label: 'Targets', group: 'Target', description: '1 point target', detail: '48.8584, 2.2945' },
    ]);
    const [lines] = describeURLState(
      {
        targets: {
          type: 'l',
          entries: [
            [1, 2, 3, 4],
            [5, 6, 7],
          ],
        },
      },
      km,
    );
    expect(lines.description).toBe('2 line targets');
    // A line entry without both ends shows its start only.
    expect(lines.detail).toBe('1.0000, 2.0000 to 3.0000, 4.0000\n5.0000, 6.0000');
    const [circles] = describeURLState(
      {
        targets: {
          type: 'c',
          entries: [
            [1, 2, 30],
            [1, 2],
          ],
        },
      },
      km,
    );
    expect(circles.detail).toBe('1.0000, 2.0000 (30 km radius)\n1.0000, 2.0000');
  });

  it('lists 12 names and counts the rest', () => {
    const at = (n: number) => describeURLState({ playerNames: names(n) }, km)[0].detail;
    expect(at(12)).toBe(names(12).join(', '));
    expect(at(13)).toBe(`${names(12).join(', ')}, +1 more`);
    const [one] = describeURLState({ playerNames: ['player-a'] }, km);
    expect(one).toMatchObject({ label: 'Player dataset', description: 'Load 1 player by name (full dataset)' });
  });

  it('counts the submissions only when there are more than players', () => {
    const players = (points: number) => [{ name: 'player-a', points: Array.from({ length: points }, () => ({ lat: 1, lng: 2 })) }];
    expect(describeURLState({ players: players(1) }, km)[0].description).toBe('1 player');
    expect(describeURLState({ players: players(2) }, km)[0].description).toBe('1 player · 2 submissions');
    expect(describeURLState({ players: [] }, km)).toEqual([]);
  });

  it('describes the map, the overlays and the layers in a fixed order, and skips empty strings', () => {
    const state: URLState = {
      layers: { arcs: true, heat: false },
      overlay: { mid: 'map-id' },
      filter: { mode: 'o', mid: 'map-id' },
      projection: '',
      style: 'dark',
      view: { lat: -0.004, lng: 12.345, zoom: 2.25 },
    };
    expect(describeURLState(state, km).map((s) => [s.id, s.description, s.detail])).toEqual([
      ['view', '-0.00, 12.35 zoom 2.3', undefined],
      ['style', 'dark', undefined],
      ['filter', 'Outside polygons', undefined],
      ['overlay', 'My Maps overlay', undefined],
      ['layers', '2 layer overrides', 'arcs: on, heat: off'],
    ]);
    expect(describeURLState({ layers: { arcs: true } }, km)[0].description).toBe('1 layer override');
  });
});

describe('pickURLState', () => {
  const state: URLState = {
    scoring: 'closest',
    style: 'dark',
    targets: { type: 'p', entries: [[1, 2]] },
    playerNames: ['player-a'],
  };

  it('keeps the ticked fields that are there, in the sections order, and nothing else', () => {
    const picked = pickURLState(state, new Set(['style', 'targets', 'view', 'scoring']));
    expect(picked).toEqual({ targets: state.targets, style: 'dark' });
    expect(Object.keys(picked)).toEqual(['targets', 'style']);
    expect(picked.targets).toBe(state.targets);
  });

  it('gives an empty state for no ticks', () => {
    expect(pickURLState(state, new Set())).toEqual({});
  });
});

describe('the sections against the recording', () => {
  it('describes every state and picks every tick as recorded', () => {
    expect(runURLSectionsScript({ describeURLState, pickURLState })).toEqual(GOLDEN);
  });
});
