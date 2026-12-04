// game-registry re-exports @tpg-kit/geo's PointOccurrence. These pin formatOccurrence's three
// kinds.
import { describe, expect, it } from 'vitest';
import type { PointOccurrence as GeoOccurrence } from '@tpg-kit/geo';
import { formatOccurrence, type PointOccurrence } from './game-registry';

describe('game-registry', () => {
  it('uses the geo type, both ways', () => {
    const fromGeo: GeoOccurrence = { type: 'tracker', game: 'Example TPG', season: '2', round: '5', server: 'Server A' };
    const here: PointOccurrence = fromGeo;
    const back: GeoOccurrence = here;
    expect(back).toBe(fromGeo);
  });

  it('labels every kind of occurrence', () => {
    expect(formatOccurrence({ type: 'official', game_id: 3, round: 47 })).toBe('Official #3 — Round 47');
    expect(formatOccurrence({ type: 'tracker', game: 'Example TPG', season: '2', round: '18' })).toBe('Example TPG — S2 R18');
    expect(formatOccurrence({ type: 'tracker', game: 'Example TPG', season: '', round: '' })).toBe('Example TPG');
    expect(formatOccurrence({ type: 'tracker', game: 'Example TPG', season: '', round: '4' })).toBe('Example TPG — R4');
    expect(formatOccurrence({ type: 'unofficial', tracker_id: 1, unofficial_game_id: 9, layer: 'Round 2' })).toBe('Unofficial #9 — Round 2');
    expect(formatOccurrence({ type: 'unofficial', tracker_id: 1, unofficial_game_id: 9, layer: 'Untitled layer' })).toBe('Unofficial #9');
    expect(formatOccurrence({ type: 'unofficial', tracker_id: 1, unofficial_game_id: 9, layer: 'Submissions' })).toBe('Unofficial #9');
  });
});
