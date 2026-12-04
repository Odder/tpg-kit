import { describe, expect, it } from 'vitest';
import { pointsToPublishCsv } from './points-csv';
import { validateCommunityCsv } from './validate-csv';
import { parseCSV } from '../csv-parser';

describe('pointsToPublishCsv', () => {
  it('readers using the original parser still get the real name, not a country column', () => {
    const csv = pointsToPublishCsv([
      { lat: 48.8584, lng: 2.2945, description: 'Eiffel Tower', metadata: { country: 'France', photo: 'a.jpg' } },
      { lat: 41.8902, lng: 12.4922, description: 'Colosseum', metadata: { country: 'Italy', photo: 'b.jpg' } },
    ]);
    const result = validateCommunityCsv(csv);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const points = parseCSV(result.canonicalCsv);
    expect(points.map((p) => p.description)).toEqual(['Eiffel Tower', 'Colosseum']);
    expect(points[0].metadata).toMatchObject({ country: 'France', photo: 'a.jpg' });
  });

  it('a name with quotes in it reads back as written, not as placeholders', () => {
    const names = ['The "Big" Tree', '"Quoted" at the start', 'ends with "quote"', 'Bob\'s "bar", Lisbon', '5" tall'];
    const csv = pointsToPublishCsv(names.map((description, i) => ({ lat: i, lng: i, description, metadata: { note: `say "${i}"` } })));
    const result = validateCommunityCsv(csv);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const points = parseCSV(result.canonicalCsv);
    expect(points.map((p) => p.description)).toEqual(names);
    expect(points.map((p) => p.metadata?.note)).toEqual(names.map((_, i) => `say "${i}"`));
  });

  it('publishes a name on one line, so its row stays whole', () => {
    const csv = pointsToPublishCsv([
      { lat: 1, lng: 2, description: 'Old\nMill' },
      { lat: 3, lng: 4, description: 'Pier' },
    ]);
    const result = validateCommunityCsv(csv);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(parseCSV(result.canonicalCsv).map((p) => p.description)).toEqual(['Old Mill', 'Pier']);
  });

  it("a column can't collide with the headers the file writes itself", () => {
    const csv = pointsToPublishCsv([{ lat: 1, lng: 2, description: 'x', metadata: { description: 'y', lat: 5 } }]);
    expect(csv.split('\n')[0]).toBe('lat,lng,description_column,lat_column,description');
  });
});
