// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { encodeURLState, decodeURLState } from '@tpg-kit/links';
import { readLinkImport, isFieldLink, linkRoster, linkToShareState, classicPath, type ClassicInput } from './link-import';

describe('readLinkImport', () => {
  it('reads a target-only announcement link (not a field)', () => {
    const q = encodeURLState({ targets: { type: 'p', entries: [[60.17, 24.94]] }, scoring: 'closest' });
    const link = readLinkImport(q)!;
    expect(link.scoring).toBe('closest');
    expect(link.targets!.mode).toBe('point');
    expect(link.targets!.entries[0].input).toContain('60.17');
    expect(isFieldLink(link)).toBe(false);
  });

  it('keeps circle radius and line ends', () => {
    const circle = readLinkImport(encodeURLState({ targets: { type: 'c', entries: [[10, 20, 750]] } }))!;
    expect(circle.targets!.mode).toBe('circle');
    expect(circle.targets!.circleRadius).toBeCloseTo(750, 0);
    const line = readLinkImport(encodeURLState({ targets: { type: 'l', entries: [[10, 20, 30, 40]] } }))!;
    expect(line.targets!.entries[0].lineEndInput).toContain('30');
  });

  it('treats players or player names as a field, and carries filter / view / voronoi', () => {
    const q = encodeURLState({
      playerNames: ['Ann', 'Bo'],
      layers: { voronoi: true },
      filter: { mode: 'o', mid: 'abc' },
      view: { lat: 1, lng: 2, zoom: 5 },
    });
    const link = readLinkImport(q)!;
    expect(isFieldLink(link)).toBe(true);
    expect(link.voronoi).toBe(true);
    expect(link.filter).toEqual({ url: 'https://www.google.com/maps/d/view?mid=abc', mode: 'outside' });
    expect(link.view).toEqual({ lat: 1, lng: 2, zoom: 5 });
  });

  it('is null for a query with nothing it understands', () => {
    expect(readLinkImport('?foo=1')).toBeNull();
    expect(readLinkImport('')).toBeNull();
  });
});

describe('linkRoster', () => {
  const players = [
    { name: 'A', points: [{ lat: 1, lng: 1 }] },
    { name: 'B', discordId: '42' },
    { name: 'C', points: [{ lat: 3, lng: 3 }] },
  ];

  it('closest: one competitor per player, tracker players by reference', () => {
    const r = linkRoster(players, 'closest');
    expect(r.map((c) => c.n)).toEqual(['A', 'B', 'C']);
    expect(r[1].m[0]).toEqual({ n: 'B', u: '42' });
    expect(r[0].m[0].p).toEqual([[1, 1]]);
  });

  it('midpoint: consecutive players pair into teams; an odd one out stays alone', () => {
    const r = linkRoster(players, 'midpoint');
    expect(r.map((c) => c.n)).toEqual(['A × B', 'C']);
    expect(r[0].m.map((m) => m.n)).toEqual(['A', 'B']);
    expect(r[1].m).toHaveLength(1);
  });
});

describe('linkToShareState', () => {
  it('falls back to the current scoring mode and keeps an empty target list empty', () => {
    const s = linkToShareState({ players: [] }, [], 'midpoint');
    expect(s.mode).toBe('midpoint');
    expect(s.targets).toEqual([]);
  });
});

describe('classicPath', () => {
  const base: ClassicInput = {
    scoring: 'closest',
    targets: [{ input: '60.17, 24.94', lineEndInput: '' }],
    targetMode: 'point',
    circleRadius: 500,
    competitors: [],
  };
  const decode = (path: string) => decodeURLState(path.slice(path.indexOf('?')))!;

  it('a closest setup without data opens Classic Closest Single with the target', () => {
    const path = classicPath(base);
    expect(path.startsWith('/closest/single?')).toBe(true);
    expect(decode(path).targets!.entries[0][0]).toBeCloseTo(60.17, 4);
  });

  it('a lone tracker player travels by name', () => {
    const path = classicPath({
      ...base,
      competitors: [{ name: 'Ann', members: [{ name: 'Ann', points: [{ lat: 1, lng: 1 }], discordId: '7' }] }],
    });
    expect(path.startsWith('/closest/single?')).toBe(true);
    expect(decode(path).playerNames).toEqual(['Ann']);
  });

  it('a closest roster opens Multi; a team travels as one merged player', () => {
    const path = classicPath({
      ...base,
      competitors: [
        {
          name: 'Team',
          members: [
            { name: 'x', points: [{ lat: 1, lng: 1 }] },
            { name: 'y', points: [{ lat: 2, lng: 2 }] },
          ],
        },
        { name: 'Solo', members: [{ name: 'Solo', points: [{ lat: 3, lng: 3 }] }] },
      ],
    });
    expect(path.startsWith('/closest/multi?')).toBe(true);
    const players = decode(path).players!;
    expect(players.map((p) => p.name)).toEqual(['Team', 'Solo']);
    expect(players[0].points).toHaveLength(2);
  });

  it('midpoint opens Multi with teams of two as consecutive players, points-only targets', () => {
    const path = classicPath({
      ...base,
      scoring: 'midpoint',
      targetMode: 'circle',
      competitors: [
        {
          name: 'A × B',
          members: [
            { name: 'A', points: [{ lat: 1, lng: 1 }] },
            { name: 'B', points: [{ lat: 2, lng: 2 }] },
          ],
        },
        { name: 'Lone', members: [{ name: 'Lone', points: [{ lat: 3, lng: 3 }] }] },
      ],
    });
    expect(path.startsWith('/midpoint/multi?')).toBe(true);
    const state = decode(path);
    expect(state.players!.map((p) => p.name)).toEqual(['A', 'B']);
    expect(state.targets!.type).toBe('p');
  });
});
