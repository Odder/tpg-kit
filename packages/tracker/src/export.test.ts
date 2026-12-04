import { describe, it, expect } from 'vitest';
import { guessesCsv, answersCsv, aliasesCsv, toGeoJson, makeZip } from './export';
import type { PlayerIndex } from './types';

const index: PlayerIndex = {
  games: ['Game A', 'Game, B'],
  servers: ['Server 1', 'Server "2"'],
  users: [
    {
      h: 'alice',
      d: 'Alice',
      stem: 'alice',
      n: 2,
      p: [
        [
          59.91,
          10.75,
          [
            [0, '2024', '1', 0],
            [1, '2024', '3', 1],
          ],
        ],
        [60.0, 11.0, [[0, '2024', '2', 0]]],
      ],
    },
    { h: 'bob', d: 'Bob', stem: 'bob', n: 1, p: [[40.0, -3.7, [[1, '2024', '1', 1]]]] },
  ],
  answers: [
    [0, '2024', '1', 59.0, 10.0],
    [1, '2024', '1', 41.0, -3.0],
  ],
};

describe('guessesCsv', () => {
  it('emits one row per submission with a header', () => {
    const lines = guessesCsv(index).trim().split('\r\n');
    expect(lines[0]).toBe('username,lat,lng,game,season,round,discord_server');
    expect(lines).toHaveLength(1 + 4); // 3 uses for Alice + 1 for Bob
  });

  it('quotes fields containing commas or quotes', () => {
    const csv = guessesCsv(index);
    expect(csv).toContain('"Game, B"');
    expect(csv).toContain('"Server ""2"""');
  });
});

describe('answersCsv', () => {
  it('emits one row per answer', () => {
    const lines = answersCsv(index).trim().split('\r\n');
    expect(lines[0]).toBe('game,season,round,lat,lng');
    expect(lines).toHaveLength(1 + 2);
  });
});

describe('aliasesCsv', () => {
  it('flattens canonical -> alias pairs', () => {
    const csv = aliasesCsv({ alice: ['alicia', 'al'] });
    const lines = csv.trim().split('\r\n');
    expect(lines).toEqual(['canonical,alias', 'alice,alicia', 'alice,al']);
  });
});

describe('toGeoJson', () => {
  it('produces a FeatureCollection with [lng,lat] points for guesses and answers', () => {
    const fc = JSON.parse(toGeoJson(index));
    expect(fc.type).toBe('FeatureCollection');
    expect(fc.features).toHaveLength(4 + 2); // 4 guess uses + 2 answers
    const first = fc.features[0];
    expect(first.geometry.coordinates).toEqual([10.75, 59.91]);
    expect(first.properties).toMatchObject({ type: 'guess', username: 'Alice', game: 'Game A' });
    const answerFeature = fc.features.find((f: any) => f.properties.type === 'answer');
    expect(answerFeature.geometry.coordinates).toEqual([10.0, 59.0]);
  });
});

describe('makeZip', () => {
  it('writes a valid store-only archive readable by unzip', async () => {
    const blob = makeZip([
      { name: 'a.txt', content: 'hello' },
      { name: 'b.csv', content: 'x,y\r\n1,2\r\n' },
    ]);
    const bytes = new Uint8Array(await blob.arrayBuffer());

    // Local file header signature at offset 0.
    const dv = new DataView(bytes.buffer);
    expect(dv.getUint32(0, true)).toBe(0x04034b50);

    // End-of-central-directory record sits in the last 22 bytes (no comment).
    const eocd = bytes.length - 22;
    expect(dv.getUint32(eocd, true)).toBe(0x06054b50);
    expect(dv.getUint16(eocd + 10, true)).toBe(2); // total entries
  });
});
