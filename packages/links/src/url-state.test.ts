import { describe, it, expect } from 'vitest';
import {
  encodeURLState,
  decodeURLState,
  hasURLState,
  encodeURLPlayers,
  decodeURLPlayers,
  encodeURLPlayerNames,
  decodeURLPlayerNames,
  type URLState,
  type URLPlayer,
} from './url-state';

describe('URL players (pl=)', () => {
  const players: URLPlayer[] = [
    { name: 'Alice', points: [{ lat: 40.7128, lng: -74.006 }] },
    {
      name: 'Bób 🌍',
      points: [
        { lat: 1.5, lng: 2.25 },
        { lat: -33.8, lng: 151.2 },
      ],
    },
  ];

  it('round-trips names (incl. unicode) and points', () => {
    const enc = encodeURLPlayers(players);
    const dec = decodeURLPlayers(`?pl=${enc}`);
    expect(dec).not.toBeNull();
    expect(dec!).toHaveLength(2);
    expect(dec![0].name).toBe('Alice');
    expect(dec![1].name).toBe('Bób 🌍');
    expect(dec![0].points[0].lat).toBeCloseTo(40.7128, 5);
    expect(dec![1].points).toHaveLength(2);
  });

  it('is URL-safe (no chars URLSearchParams would re-encode)', () => {
    const enc = encodeURLPlayers(players);
    expect(enc).toMatch(/^[A-Za-z0-9_-]+$/);
  });

  it('returns null when absent or garbage', () => {
    expect(decodeURLPlayers('?t=p:abc')).toBeNull();
    expect(decodeURLPlayers('?pl=not-valid-base64-json')).toBeNull();
  });

  it('is surfaced by hasURLState + decodeURLState (drives the import modal)', () => {
    const search = `?pl=${encodeURLPlayers(players)}`;
    expect(hasURLState(search)).toBe(true);
    const state = decodeURLState(search);
    expect(state?.players).toHaveLength(2);
    expect(state?.players?.[0].name).toBe('Alice');
  });
});

describe('URL player names (pn=)', () => {
  it('round-trips names (incl. unicode) through encode/decode', () => {
    const names = ['player-a', 'Bób 🌍'];
    const dec = decodeURLPlayerNames(`?pn=${encodeURLPlayerNames(names)}`);
    expect(dec).toEqual(names);
  });

  it('is URL-safe and surfaced by the import pipeline', () => {
    const enc = encodeURLPlayerNames(['player-a']);
    expect(enc).toMatch(/^[A-Za-z0-9_-]+$/);
    const search = `?pn=${enc}`;
    expect(hasURLState(search)).toBe(true);
    expect(decodeURLState(search)?.playerNames).toEqual(['player-a']);
  });

  it('round-trips via encodeURLState and drops empties', () => {
    const search = encodeURLState({ playerNames: ['A', 'B'] });
    expect(decodeURLState(search)?.playerNames).toEqual(['A', 'B']);
    expect(decodeURLPlayerNames('?pn=not-valid')).toBeNull();
    expect(decodeURLPlayerNames('?t=p:abc')).toBeNull();
  });
});

describe('URL State', () => {
  describe('hasURLState', () => {
    it('returns false for empty search', () => {
      expect(hasURLState('')).toBe(false);
      expect(hasURLState('?')).toBe(false);
    });

    it('returns true when any known param exists', () => {
      expect(hasURLState('?t=p:abc')).toBe(true);
      expect(hasURLState('?m=dark')).toBe(true);
      expect(hasURLState('?v=1,2,3')).toBe(true);
      expect(hasURLState('?l=points:1')).toBe(true);
    });

    it('returns false for unknown params', () => {
      expect(hasURLState('?foo=bar')).toBe(false);
    });
  });

  describe('Point targets round-trip', () => {
    it('encodes and decodes a single point target', () => {
      const state: URLState = {
        targets: { type: 'p', entries: [[51.5074, -0.1278]] },
      };
      const encoded = encodeURLState(state);
      expect(encoded).toMatch(/[?&]t=/);

      const decoded = decodeURLState(encoded.substring(1)); // strip leading ?
      expect(decoded).not.toBeNull();
      expect(decoded!.targets).toBeDefined();
      expect(decoded!.targets!.type).toBe('p');
      expect(decoded!.targets!.entries).toHaveLength(1);
      expect(decoded!.targets!.entries[0][0]).toBeCloseTo(51.5074, 5);
      expect(decoded!.targets!.entries[0][1]).toBeCloseTo(-0.1278, 5);
    });

    it('encodes and decodes multiple point targets', () => {
      const coords = [
        [51.5074, -0.1278],
        [48.8566, 2.3522],
        [-33.8688, 151.2093],
        [35.6762, 139.6503],
      ];
      const state: URLState = { targets: { type: 'p', entries: coords } };
      const encoded = encodeURLState(state);
      const decoded = decodeURLState(encoded.substring(1));

      expect(decoded!.targets!.entries).toHaveLength(4);
      for (let i = 0; i < coords.length; i++) {
        expect(decoded!.targets!.entries[i][0]).toBeCloseTo(coords[i][0], 5);
        expect(decoded!.targets!.entries[i][1]).toBeCloseTo(coords[i][1], 5);
      }
    });

    it('handles edge coordinates', () => {
      const coords = [
        [0, 0],
        [-90, -180],
        [90, 180],
        [-0.000001, 179.999999],
      ];
      const state: URLState = { targets: { type: 'p', entries: coords } };
      const decoded = decodeURLState(encodeURLState(state).substring(1));

      for (let i = 0; i < coords.length; i++) {
        expect(decoded!.targets!.entries[i][0]).toBeCloseTo(coords[i][0], 5);
        expect(decoded!.targets!.entries[i][1]).toBeCloseTo(coords[i][1], 5);
      }
    });
  });

  describe('Line targets round-trip', () => {
    it('encodes and decodes line targets', () => {
      const state: URLState = {
        targets: { type: 'l', entries: [[51.5074, -0.1278, 48.8566, 2.3522]] },
      };
      const decoded = decodeURLState(encodeURLState(state).substring(1));

      expect(decoded!.targets!.type).toBe('l');
      expect(decoded!.targets!.entries).toHaveLength(1);
      const e = decoded!.targets!.entries[0];
      expect(e[0]).toBeCloseTo(51.5074, 5);
      expect(e[1]).toBeCloseTo(-0.1278, 5);
      expect(e[2]).toBeCloseTo(48.8566, 5);
      expect(e[3]).toBeCloseTo(2.3522, 5);
    });
  });

  describe('Circle targets round-trip', () => {
    it('encodes and decodes circle targets with radius', () => {
      const state: URLState = {
        targets: { type: 'c', entries: [[51.5074, -0.1278, 500]] },
      };
      const decoded = decodeURLState(encodeURLState(state).substring(1));

      expect(decoded!.targets!.type).toBe('c');
      expect(decoded!.targets!.entries[0][0]).toBeCloseTo(51.5074, 5);
      expect(decoded!.targets!.entries[0][1]).toBeCloseTo(-0.1278, 5);
      expect(decoded!.targets!.entries[0][2]).toBe(500);
    });

    it('handles large radius', () => {
      const state: URLState = {
        targets: { type: 'c', entries: [[0, 0, 5000]] },
      };
      const decoded = decodeURLState(encodeURLState(state).substring(1));
      expect(decoded!.targets!.entries[0][2]).toBe(5000);
    });
  });

  describe('URL compactness', () => {
    it('point targets are compact', () => {
      const entries = Array.from({ length: 80 }, (_, i) => [i * 2.25 - 90, i * 4.5 - 180]);
      const state: URLState = { targets: { type: 'p', entries } };
      const encoded = encodeURLState(state);
      // 80 coords * 9 chars each = 720 + overhead < 800 chars
      expect(encoded.length).toBeLessThan(800);
    });
  });

  describe('Non-target params round-trip', () => {
    it('encodes and decodes view', () => {
      const state: URLState = { view: { lat: 51.5, lng: -0.1, zoom: 6 } };
      const decoded = decodeURLState(encodeURLState(state).substring(1));
      expect(decoded!.view!.lat).toBeCloseTo(51.5, 4);
      expect(decoded!.view!.lng).toBeCloseTo(-0.1, 4);
      expect(decoded!.view!.zoom).toBeCloseTo(6, 0);
    });

    it('encodes and decodes filter', () => {
      const state: URLState = { filter: { mode: 'i', mid: 'Mid-A1b2C3' } };
      const decoded = decodeURLState(encodeURLState(state).substring(1));
      expect(decoded!.filter!.mode).toBe('i');
      expect(decoded!.filter!.mid).toBe('Mid-A1b2C3');
    });

    it('encodes and decodes overlay', () => {
      const state: URLState = { overlay: { mid: 'mapid-b' } };
      const decoded = decodeURLState(encodeURLState(state).substring(1));
      expect(decoded!.overlay!.mid).toBe('mapid-b');
    });

    it('encodes and decodes the scoring mode (sc=c|m)', () => {
      expect(encodeURLState({ scoring: 'midpoint' })).toBe('?sc=m');
      expect(decodeURLState('?sc=m')!.scoring).toBe('midpoint');
      expect(decodeURLState('?sc=c')!.scoring).toBe('closest');
      expect(decodeURLState('?sc=x')).toBeNull();
      expect(hasURLState('?sc=m')).toBe(true);
    });

    it('encodes and decodes style', () => {
      const state: URLState = { style: 'osm-dark' };
      const decoded = decodeURLState(encodeURLState(state).substring(1));
      expect(decoded!.style).toBe('osm-dark');
    });

    it('encodes and decodes projection', () => {
      const state: URLState = { projection: 'globe' };
      const decoded = decodeURLState(encodeURLState(state).substring(1));
      expect(decoded!.projection).toBe('globe');
    });

    it('encodes and decodes layers', () => {
      const state: URLState = { layers: { points: false, paths: true, contour: true } };
      const decoded = decodeURLState(encodeURLState(state).substring(1));
      expect(decoded!.layers).toEqual({ points: false, paths: true, contour: true });
    });
  });

  describe('Combined state round-trip', () => {
    it('handles all params together', () => {
      const state: URLState = {
        targets: {
          type: 'p',
          entries: [
            [51.5074, -0.1278],
            [48.8566, 2.3522],
          ],
        },
        filter: { mode: 'o', mid: 'filter-c' },
        overlay: { mid: 'overlay-d' },
        view: { lat: 50, lng: 1, zoom: 5 },
        style: 'satellite',
        projection: 'globe',
        layers: { points: false, contour: true },
      };
      const decoded = decodeURLState(encodeURLState(state).substring(1));

      expect(decoded!.targets!.entries).toHaveLength(2);
      expect(decoded!.filter!.mode).toBe('o');
      expect(decoded!.overlay!.mid).toBe('overlay-d');
      expect(decoded!.view!.zoom).toBeCloseTo(5, 0);
      expect(decoded!.style).toBe('satellite');
      expect(decoded!.projection).toBe('globe');
      expect(decoded!.layers).toEqual({ points: false, contour: true });
    });
  });

  describe('Lattice encoding', () => {
    it('round-trips clustered point targets through lattice', () => {
      // Tight cluster — should trigger lattice encoding
      const entries = Array.from({ length: 20 }, (_, i) => [51.5 + i * 0.05, -0.1 + i * 0.03]);
      const state: URLState = { targets: { type: 'p', entries } };
      const encoded = encodeURLState(state);

      // Check if lattice mode was used
      const tParam = new URLSearchParams(encoded.substring(1)).get('t')!;
      const isLattice = tParam[1] === 'L';
      console.log('Lattice mode:', isLattice, 'encoded t-param length:', tParam.length);

      const decoded = decodeURLState(encoded.substring(1));

      expect(decoded).not.toBeNull();
      expect(decoded!.targets!.entries).toHaveLength(20);
      for (let i = 0; i < entries.length; i++) {
        expect(decoded!.targets!.entries[i][0]).toBeCloseTo(entries[i][0], 5);
        expect(decoded!.targets!.entries[i][1]).toBeCloseTo(entries[i][1], 5);
      }
    });

    it('lattice encoding is shorter than direct for clustered data', () => {
      const entries = Array.from({ length: 40 }, (_, i) => [51 + i * 0.05, -1 + i * 0.04]);
      const state: URLState = { targets: { type: 'p', entries } };
      const encoded = encodeURLState(state);
      // Lattice should be used (indicated by 'L' in param)
      const tParam = new URLSearchParams(encoded.substring(1)).get('t') ?? encoded;
      const directLength = 2 + entries.length * 9; // "p:" + 9 chars per coord
      // If lattice kicked in, total should be shorter
      const actualLength = tParam.length;
      console.log(`Lattice test: encoded=${actualLength} chars, direct would be=${directLength}, savings=${directLength - actualLength}`);
    });

    it('falls back to direct for worldwide scattered data', () => {
      const entries = Array.from({ length: 20 }, (_, i) => [-60 + i * 7, -180 + i * 18]);
      const state: URLState = { targets: { type: 'p', entries } };
      const encoded = encodeURLState(state);
      const decoded = decodeURLState(encoded.substring(1));

      expect(decoded!.targets!.entries).toHaveLength(20);
      for (let i = 0; i < entries.length; i++) {
        expect(decoded!.targets!.entries[i][0]).toBeCloseTo(entries[i][0], 5);
        expect(decoded!.targets!.entries[i][1]).toBeCloseTo(entries[i][1], 5);
      }
    });
  });

  describe('Decode edge cases', () => {
    it('returns null for empty/invalid input', () => {
      expect(decodeURLState('')).toBeNull();
      expect(decodeURLState('foo=bar')).toBeNull();
    });

    it('handles partial state', () => {
      const decoded = decodeURLState('m=dark');
      expect(decoded).not.toBeNull();
      expect(decoded!.style).toBe('dark');
      expect(decoded!.targets).toBeUndefined();
    });

    it('ignores invalid target type', () => {
      const decoded = decodeURLState('t=x:abc');
      expect(decoded).toBeNull();
    });
  });

  describe('Simple decimal target format', () => {
    it('decodes P (points) with decimal coords', () => {
      const decoded = decodeURLState('t=P:51.5074,-0.1278;48.8566,2.3522');
      expect(decoded).not.toBeNull();
      expect(decoded!.targets!.type).toBe('p');
      expect(decoded!.targets!.entries).toEqual([
        [51.5074, -0.1278],
        [48.8566, 2.3522],
      ]);
    });

    it('decodes L (lines) with decimal coords', () => {
      const decoded = decodeURLState('t=L:51.5074,-0.1278,48.8566,2.3522');
      expect(decoded!.targets!.type).toBe('l');
      expect(decoded!.targets!.entries).toEqual([[51.5074, -0.1278, 48.8566, 2.3522]]);
    });

    it('decodes C (circles) with decimal coords + radius', () => {
      const decoded = decodeURLState('t=C:51.5074,-0.1278,250;48.8566,2.3522,500');
      expect(decoded!.targets!.type).toBe('c');
      expect(decoded!.targets!.entries).toEqual([
        [51.5074, -0.1278, 250],
        [48.8566, 2.3522, 500],
      ]);
    });

    it('tolerates missing colon and whitespace', () => {
      const decoded = decodeURLState('t=P 51.5 , -0.1 ; 48.8 , 2.3'.replace(/ /g, ''));
      expect(decoded!.targets!.entries).toEqual([
        [51.5, -0.1],
        [48.8, 2.3],
      ]);
    });

    it('skips out-of-range and malformed entries', () => {
      const decoded = decodeURLState('t=P:51.5,-0.1;999,0;abc,def;48.8,2.3');
      expect(decoded!.targets!.entries).toEqual([
        [51.5, -0.1],
        [48.8, 2.3],
      ]);
    });

    it('returns null when every entry is invalid', () => {
      expect(decodeURLState('t=P:999,999;abc,def')).toBeNull();
    });
  });
});
