import { describe, it, expect } from 'vitest';
import { toolPath } from './tool-link';
import { decodeURLState } from './url-state';
import { roundTargetLink, roundFieldLink, playerDatasetLink } from './deeplink';

const target = { targets: { type: 'p' as const, entries: [[60.17, 24.94]] } };
const query = (path: string) => path.slice(path.indexOf('?'));

const on = { analysisLinks: true }; // the analysisLinks flag, as the app passes it

describe('toolPath — with the analysisLinks flag off (the shipped default)', () => {
  it('sends a target-only closest link to Classic Closest Single', () => {
    expect(toolPath({ ...target, scoring: 'closest' }, 'single').startsWith('/closest/single?')).toBe(true);
  });

  it('sends a field to the matching Multi page, midpoint to Midpoint', () => {
    const players = [{ name: 'Ann', points: [{ lat: 1, lng: 1 }] }];
    expect(toolPath({ ...target, players, scoring: 'closest' }, 'multi').startsWith('/closest/multi?')).toBe(true);
    expect(toolPath({ ...target, players, scoring: 'midpoint' }, 'multi').startsWith('/midpoint/multi?')).toBe(true);
    expect(toolPath({ ...target, scoring: 'midpoint' }, 'single').startsWith('/midpoint/single?')).toBe(true);
  });

  it('drops sc= — the classic route already says which mode it is', () => {
    const path = toolPath({ ...target, scoring: 'midpoint' }, 'single');
    expect(path).not.toContain('sc=');
    expect(decodeURLState(query(path))!.targets!.entries[0][0]).toBeCloseTo(60.17, 4);
  });

  it('defaults to the closest side when no scoring is given (host {maplink})', () => {
    expect(toolPath(target, 'single').startsWith('/closest/single?')).toBe(true);
  });
});

describe('toolPath — with the flag on', () => {
  it('sends every link to Analysis, carrying the scoring mode', () => {
    const mid = toolPath({ ...target, scoring: 'midpoint' }, 'single', on);
    expect(mid.startsWith('/analysis/proximity?')).toBe(true);
    expect(decodeURLState(query(mid))!.scoring).toBe('midpoint');
    expect(toolPath({ ...target, scoring: 'closest' }, 'multi', on).startsWith('/analysis/proximity?')).toBe(true);
  });
});

describe('the Games links follow the same flag', () => {
  it('open the classic pages by default and Analysis once flipped', () => {
    expect(roundTargetLink({ lat: 1, lng: 2 }).startsWith('/closest/single?')).toBe(true);
    expect(roundFieldLink({ lat: 1, lng: 2 }, [{ name: 'Ann', coord: { lat: 3, lng: 4 } }]).startsWith('/closest/multi?')).toBe(true);
    expect(playerDatasetLink('Ann').startsWith('/closest/single?')).toBe(true);
    expect(roundTargetLink({ lat: 1, lng: 2 }, on).startsWith('/analysis/proximity?')).toBe(true);
  });
});
