import { describe, it, expect } from 'vitest';
import { parseDelimited, inferColumnRoles, buildCsvMessages, csvToMessages } from './csv-submissions';

describe('parseDelimited', () => {
  it('detects tabs even when coordinate cells contain commas', () => {
    const t = parseDelimited('Alice\t48.8584, 2.2945\nBob\t40.7128, -74.0060');
    expect(t?.delimiter).toBe('\t');
    expect(t?.headers).toBeNull();
    expect(t?.rows).toHaveLength(2);
    expect(t?.ncols).toBe(2);
  });

  it('detects a comma delimiter with split lat/lng columns', () => {
    const t = parseDelimited('Alice,48.8584,2.2945\nBob,40.7128,-74.0060');
    expect(t?.delimiter).toBe(',');
    expect(t?.ncols).toBe(3);
  });

  it('recognizes a header row by keywords', () => {
    const t = parseDelimited('Name,Latitude,Longitude\nAlice,48.85,2.29');
    expect(t?.headers).toEqual(['Name', 'Latitude', 'Longitude']);
    expect(t?.rows).toHaveLength(1);
  });

  it('recognizes a header row by labels-over-numbers', () => {
    const t = parseDelimited('player,lat,lng\nAlice,1.5,2.5\nBob,3.5,4.5');
    expect(t?.headers).not.toBeNull();
    expect(t?.rows).toHaveLength(2);
  });

  it('returns null for non-tabular text', () => {
    expect(parseDelimited('just a sentence with no structure')).toBeNull();
  });
});

describe('inferColumnRoles', () => {
  it('finds a name column and a full-coordinate column', () => {
    const t = parseDelimited('Alice\t48.8584, 2.2945\nBob\t40.7128, -74.0060')!;
    expect(inferColumnRoles(t)).toEqual(['name', 'coord']);
  });

  it('splits latitude and longitude by range when unlabeled', () => {
    // Second column stays within ±90 (lat); third reaches 120 (lng).
    const t = parseDelimited('Alice,48.85,120.5\nBob,12.0,-150.0')!;
    expect(inferColumnRoles(t)).toEqual(['name', 'lat', 'lng']);
  });

  it('honors lat/lng headers even when both are in latitude range', () => {
    const t = parseDelimited('who,lng,lat\nAlice,2.29,48.85\nBob,-1.0,40.0')!;
    expect(inferColumnRoles(t)).toEqual(['name', 'lng', 'lat']);
  });

  it('ignores extra columns', () => {
    const t = parseDelimited('Name,Score,Lat,Lng\nAlice,99,48.85,2.29')!;
    const roles = inferColumnRoles(t);
    expect(roles[0]).toBe('name');
    expect(roles[2]).toBe('lat');
    expect(roles[3]).toBe('lng');
  });
});

describe('buildCsvMessages', () => {
  it('builds one csv-sourced submission per row', () => {
    const t = parseDelimited('Name,Lat,Lng\nAlice,48.8584,2.2945\nBob,40.7128,-74.0060')!;
    const { messages, imported, skipped } = buildCsvMessages(t, inferColumnRoles(t));
    expect(imported).toBe(2);
    expect(skipped).toBe(0);
    expect(messages[0].username).toBe('Alice');
    expect(messages[0].source).toBe('csv');
    expect(messages[0].entries[0].coord.lat).toBeCloseTo(48.8584, 4);
    expect(messages[0].entries[0].coord.lng).toBeCloseTo(2.2945, 4);
    expect(messages[0].entries[0].player).toBe('Alice');
  });

  it('skips rows whose coordinate cannot be read', () => {
    const t = parseDelimited('Name,Lat,Lng\nAlice,48.85,2.29\nBob,n/a,n/a')!;
    const { imported, skipped } = buildCsvMessages(t, inferColumnRoles(t));
    expect(imported).toBe(1);
    expect(skipped).toBe(1);
  });

  it('names anonymous rows when no name column exists', () => {
    const t = parseDelimited('48.85, 2.29\n40.71, -74.00')!;
    const result = csvToMessages('48.85, 2.29\n40.71, -74.00');
    expect(result?.messages[0].username).toMatch(/Player 1/);
    expect(t.ncols).toBe(2);
  });

  it('round-trips a full Google Sheets-style paste', () => {
    const paste = ['Player\tCoordinates', 'player-a\t48.8584, 2.2945', 'player-b\thttps://www.google.com/maps?q=40.7128,-74.0060'].join('\n');
    const result = csvToMessages(paste)!;
    expect(result.roles).toEqual(['name', 'coord']);
    expect(result.imported).toBe(2);
    expect(result.messages[1].username).toBe('player-b');
    expect(result.messages[1].entries[0].coord.lng).toBeCloseTo(-74.006, 3);
  });
});
