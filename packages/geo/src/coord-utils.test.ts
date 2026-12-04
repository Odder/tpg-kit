import { describe, it, expect } from 'vitest';
import { parseCoordinate, extractCoordinates, coordinateInputText, isValidCoordinate } from './coord-utils';

/**
 * A round announcement pasted into the target input: one coordinate in the
 * header, and two links whose ids are full of digits. The target loader used to
 * preview 36.974072, -121.999873 and then import -66, -3.
 *
 * The links are synthetic (D51), in the shape of a real announcement's: a Maps
 * short code and a Sheets id of the same lengths, with the digits and direction
 * letters the parsers read in the same order (the Sheets id's 66S and -3W are
 * the loose parse's -66, -3), so every parser step finds what it found there.
 */
const ROUND_ANNOUNCEMENT = [
  '# Round 16: Santa Cruz, Santa Cruz-Watsonville, CA MSA - [36.974072, -121.999873](<https://maps.app.goo.gl/FAKEx1sMAPy2ok3Zq>)',
  'Tracker: when round finishes',
  '[Leaderboard](<https://docs.google.com/spreadsheets/d/1FAKE_sheet66SforTPGKIT4ExampleZ7-3WfakeK3d0/edit?usp=sharing>)',
].join('\n');

/** What an <input> hands back after a multi-line paste: newlines flattened. */
const FLATTENED_ANNOUNCEMENT = ROUND_ANNOUNCEMENT.replace(/\r?\n/g, ' ');

describe('parseCoordinate', () => {
  // Helper to check approximate equality for floating point
  const expectCoord = (result: ReturnType<typeof parseCoordinate>, lat: number, lng: number, precision = 4) => {
    expect(result).not.toBeNull();
    expect(result!.lat).toBeCloseTo(lat, precision);
    expect(result!.lng).toBeCloseTo(lng, precision);
  };

  describe('Basic decimal formats', () => {
    it('parses comma-separated coordinates', () => {
      expectCoord(parseCoordinate('40.7128, -74.0060'), 40.7128, -74.006);
    });

    it('parses comma-separated without space', () => {
      expectCoord(parseCoordinate('40.7128,-74.0060'), 40.7128, -74.006);
    });

    it('parses space-separated coordinates', () => {
      expectCoord(parseCoordinate('40.7128 -74.0060'), 40.7128, -74.006);
    });

    it('parses tab-separated coordinates', () => {
      expectCoord(parseCoordinate('40.7128\t-74.0060'), 40.7128, -74.006);
    });

    it('parses semicolon-separated coordinates', () => {
      expectCoord(parseCoordinate('40.7128; -74.0060'), 40.7128, -74.006);
    });

    it('parses pipe-separated coordinates', () => {
      expectCoord(parseCoordinate('40.7128 | -74.0060'), 40.7128, -74.006);
    });

    it('parses integers', () => {
      expectCoord(parseCoordinate('40, -74'), 40, -74);
    });

    it('handles extra whitespace', () => {
      expectCoord(parseCoordinate('  40.7128  ,  -74.0060  '), 40.7128, -74.006);
    });

    it('handles negative latitude', () => {
      expectCoord(parseCoordinate('-33.8688, 151.2093'), -33.8688, 151.2093);
    });

    it('handles both negative', () => {
      expectCoord(parseCoordinate('-33.8688, -70.1234'), -33.8688, -70.1234);
    });
  });

  describe('Bracketed formats', () => {
    it('parses parentheses', () => {
      expectCoord(parseCoordinate('(40.7128, -74.0060)'), 40.7128, -74.006);
    });

    it('parses square brackets', () => {
      expectCoord(parseCoordinate('[40.7128, -74.0060]'), 40.7128, -74.006);
    });

    it('parses curly braces', () => {
      expectCoord(parseCoordinate('{40.7128, -74.0060}'), 40.7128, -74.006);
    });
  });

  describe('Direction letters (N/S/E/W)', () => {
    it('parses direction after number: "40.7128N, 74.0060W"', () => {
      expectCoord(parseCoordinate('40.7128N, 74.0060W'), 40.7128, -74.006);
    });

    it('parses direction before number: "N40.7128, W74.0060"', () => {
      expectCoord(parseCoordinate('N40.7128, W74.0060'), 40.7128, -74.006);
    });

    it('parses with spaces: "40.7128 N 74.0060 W"', () => {
      expectCoord(parseCoordinate('40.7128 N 74.0060 W'), 40.7128, -74.006);
    });

    it('parses lowercase: "40.7128n, 74.0060w"', () => {
      expectCoord(parseCoordinate('40.7128n, 74.0060w'), 40.7128, -74.006);
    });

    it('parses south and east: "33.8688S, 151.2093E"', () => {
      expectCoord(parseCoordinate('33.8688S, 151.2093E'), -33.8688, 151.2093);
    });

    it('parses mixed format: "N 40.7128, W 74.0060"', () => {
      expectCoord(parseCoordinate('N 40.7128, W 74.0060'), 40.7128, -74.006);
    });
  });

  describe('DMS (Degrees, Minutes, Seconds)', () => {
    it('parses DMS with degree symbol: 40°42\'46"N 74°0\'22"W', () => {
      // 40°42'46"N = 40 + 42/60 + 46/3600 ≈ 40.7128
      // 74°0'22"W = -(74 + 0/60 + 22/3600) ≈ -74.0061
      const result = parseCoordinate('40°42\'46"N 74°0\'22"W');
      expectCoord(result, 40.7128, -74.0061, 3);
    });

    it('parses DMS with d/m/s notation: "40d42m46sN 74d0m22sW"', () => {
      const result = parseCoordinate('40d42m46sN 74d0m22sW');
      expectCoord(result, 40.7128, -74.0061, 3);
    });

    it('parses DMS with spaces: "40° 42\' 46" N, 74° 0\' 22" W"', () => {
      const result = parseCoordinate('40° 42\' 46" N, 74° 0\' 22" W');
      expectCoord(result, 40.7128, -74.0061, 3);
    });

    it('parses degrees and minutes only: "40°42\'N 74°0\'W"', () => {
      // 40°42'N = 40 + 42/60 = 40.7
      const result = parseCoordinate("40°42'N 74°0'W");
      expectCoord(result, 40.7, -74.0, 2);
    });
  });

  describe('Google Maps URLs', () => {
    it('parses ?q= format', () => {
      expectCoord(parseCoordinate('https://www.google.com/maps?q=40.7128,-74.0060'), 40.7128, -74.006);
    });

    it('parses @ format', () => {
      expectCoord(parseCoordinate('https://www.google.com/maps/@40.7128,-74.0060,15z'), 40.7128, -74.006);
    });

    it('parses place URL with @', () => {
      expectCoord(parseCoordinate('https://www.google.com/maps/place/New+York/@40.7128,-74.0060,12z'), 40.7128, -74.006);
    });

    it('parses maps.google.com', () => {
      expectCoord(parseCoordinate('https://maps.google.com/?q=40.7128,-74.0060'), 40.7128, -74.006);
    });

    it('parses goo.gl shortened URLs with @', () => {
      // If the URL contains @lat,lng it should still work
      expectCoord(parseCoordinate('https://goo.gl/maps/@40.7128,-74.0060'), 40.7128, -74.006);
    });

    it('takes a place link’s pin, not the camera behind @', () => {
      expectCoord(
        parseCoordinate(
          'https://www.google.com/maps/place/Eiffel+Tower/@48.8583701,2.2919064,17z/data=!3m1!4b1!4m6!3m5!1s0x47e66e2964e34e2d:0x8ddca9ee380ef7e0!8m2!3d48.8583701!4d2.2944813!16zL20vMDJqODE?entry=ttu',
        ),
        48.8583701,
        2.2944813,
        7,
      );
    });

    it('parses api=1 ?query= links', () => {
      expectCoord(parseCoordinate('https://www.google.com/maps/search/?api=1&query=47.5951518,-122.3316393'), 47.5951518, -122.3316393);
      expectCoord(parseCoordinate('https://www.google.com/maps/search/?api=1&query=47.5951518%2C-122.3316393'), 47.5951518, -122.3316393);
    });

    it('parses /maps/search/lat,+lng links', () => {
      expectCoord(parseCoordinate('https://www.google.com/maps/search/47.5951518,+-122.3316393?entry=tts'), 47.5951518, -122.3316393);
    });
  });

  describe('Plus codes', () => {
    it('parses a full code, bare or in a link', () => {
      expectCoord(parseCoordinate('8FVC2222+22'), 47.0000625, 8.0000625, 7);
      expectCoord(parseCoordinate('8fvc2222+22 Lucerne'), 47.0000625, 8.0000625, 7);
      expectCoord(parseCoordinate('https://plus.codes/8FVC2222+22'), 47.0000625, 8.0000625, 7);
      expectCoord(parseCoordinate('https://www.google.com/maps/place/8FVC2222%2B22'), 47.0000625, 8.0000625, 7);
    });

    it('refuses a short code', () => {
      expect(parseCoordinate('9G8F+6X')).toBeNull();
      expect(parseCoordinate('9G8F+6X Zürich')).toBeNull();
    });

    it('survives a stray % in the input', () => {
      expect(parseCoordinate('100% sure')).toBeNull();
    });
  });

  describe('Decimal commas', () => {
    it('parses them with direction letters', () => {
      expectCoord(parseCoordinate('48,85762° N, 2,29496° E'), 48.85762, 2.29496);
      expectCoord(parseCoordinate('33,8688° S, 70,6693° W'), -33.8688, -70.6693);
    });

    it('parses them bare with four decimals', () => {
      expectCoord(parseCoordinate('48,8576 2,2949'), 48.8576, 2.2949);
    });

    it('leaves an ordinary comma pair alone', () => {
      expectCoord(parseCoordinate('40.7128, -74.0060'), 40.7128, -74.006);
      expectCoord(parseCoordinate('40, -74'), 40, -74);
    });

    it('survives a long run of whitespace', () => {
      expect(parseCoordinate(`12,3456${' '.repeat(4000)}x`)).toBeNull();
    });
  });

  describe('OpenStreetMap URLs', () => {
    it('parses #map= format', () => {
      expectCoord(parseCoordinate('https://www.openstreetmap.org/#map=15/40.7128/-74.0060'), 40.7128, -74.006);
    });

    it('parses with higher zoom', () => {
      expectCoord(parseCoordinate('https://www.openstreetmap.org/#map=18/40.7128/-74.0060'), 40.7128, -74.006);
    });
  });

  describe('URL with query parameters', () => {
    it('parses lat/lng parameters', () => {
      expectCoord(parseCoordinate('https://example.com/?lat=40.7128&lng=-74.0060'), 40.7128, -74.006);
    });

    it('parses latitude/longitude parameters', () => {
      expectCoord(parseCoordinate('https://example.com/?latitude=40.7128&longitude=-74.0060'), 40.7128, -74.006);
    });

    it('parses lat/lon parameters', () => {
      expectCoord(parseCoordinate('https://example.com/?lat=40.7128&lon=-74.0060'), 40.7128, -74.006);
    });
  });

  describe('Edge cases and invalid inputs', () => {
    it('returns null for empty string', () => {
      expect(parseCoordinate('')).toBeNull();
    });

    it('returns null for whitespace only', () => {
      expect(parseCoordinate('   ')).toBeNull();
    });

    it('returns null for null/undefined', () => {
      expect(parseCoordinate(null as unknown as string)).toBeNull();
      expect(parseCoordinate(undefined as unknown as string)).toBeNull();
    });

    it('returns null for single number', () => {
      expect(parseCoordinate('40.7128')).toBeNull();
    });

    it('returns null for invalid latitude (> 90)', () => {
      expect(parseCoordinate('95.0, -74.0060')).toBeNull();
    });

    it('returns null for invalid latitude (< -90)', () => {
      expect(parseCoordinate('-95.0, -74.0060')).toBeNull();
    });

    it('returns null for invalid longitude (> 180)', () => {
      expect(parseCoordinate('40.7128, 185.0')).toBeNull();
    });

    it('returns null for invalid longitude (< -180)', () => {
      expect(parseCoordinate('40.7128, -185.0')).toBeNull();
    });

    it('returns null for text', () => {
      expect(parseCoordinate('New York City')).toBeNull();
    });

    it('returns null for three numbers', () => {
      expect(parseCoordinate('40.7128, -74.0060, 15')).toBeNull();
    });
  });

  describe('Boundary values', () => {
    it('accepts latitude = 90 (North Pole)', () => {
      expectCoord(parseCoordinate('90, 0'), 90, 0);
    });

    it('accepts latitude = -90 (South Pole)', () => {
      expectCoord(parseCoordinate('-90, 0'), -90, 0);
    });

    it('accepts longitude = 180', () => {
      expectCoord(parseCoordinate('0, 180'), 0, 180);
    });

    it('accepts longitude = -180', () => {
      expectCoord(parseCoordinate('0, -180'), 0, -180);
    });

    it('accepts origin (0, 0)', () => {
      expectCoord(parseCoordinate('0, 0'), 0, 0);
    });
  });

  describe('Real-world examples', () => {
    it('parses New York City', () => {
      expectCoord(parseCoordinate('40.7128, -74.0060'), 40.7128, -74.006);
    });

    it('parses Sydney, Australia', () => {
      expectCoord(parseCoordinate('-33.8688, 151.2093'), -33.8688, 151.2093);
    });

    it('parses Tokyo, Japan', () => {
      expectCoord(parseCoordinate('35.6762, 139.6503'), 35.6762, 139.6503);
    });

    it('parses London, UK', () => {
      expectCoord(parseCoordinate('51.5074, -0.1278'), 51.5074, -0.1278);
    });

    it('parses Cape Town, South Africa', () => {
      expectCoord(parseCoordinate('-33.9249, 18.4241'), -33.9249, 18.4241);
    });
  });
});

describe('isValidCoordinate', () => {
  it('returns true for valid coordinates', () => {
    expect(isValidCoordinate(40.7128, -74.006)).toBe(true);
  });

  it('returns false for NaN latitude', () => {
    expect(isValidCoordinate(NaN, -74.006)).toBe(false);
  });

  it('returns false for NaN longitude', () => {
    expect(isValidCoordinate(40.7128, NaN)).toBe(false);
  });

  it('returns false for Infinity', () => {
    expect(isValidCoordinate(Infinity, -74.006)).toBe(false);
    expect(isValidCoordinate(40.7128, Infinity)).toBe(false);
  });

  it('returns false for out of range latitude', () => {
    expect(isValidCoordinate(91, 0)).toBe(false);
    expect(isValidCoordinate(-91, 0)).toBe(false);
  });

  it('returns false for out of range longitude', () => {
    expect(isValidCoordinate(0, 181)).toBe(false);
    expect(isValidCoordinate(0, -181)).toBe(false);
  });
});

describe('coordinateInputText', () => {
  it('stores the coordinate that was previewed, not the pasted message', () => {
    // The target loader's preview reads the paste with extractCoordinates…
    const previewed = extractCoordinates(ROUND_ANNOUNCEMENT)[0];
    expect(previewed).toEqual({ lat: 36.974072, lng: -121.999873 });

    // …so importing must land on that same point, whatever the field holds.
    const stored = coordinateInputText(previewed, FLATTENED_ANNOUNCEMENT);
    expect(parseCoordinate(stored)).toEqual(previewed);
  });

  it('does not trust a lone parse of a whole pasted message', () => {
    // The trap the loader used to fall into: read on its own, the flattened
    // paste still yields *a* coordinate — scraped out of the Sheets link id.
    const loose = parseCoordinate(FLATTENED_ANNOUNCEMENT);
    expect(loose).toEqual({ lat: -66, lng: -3 });
  });

  it('keeps the text the user wrote when it means the same point', () => {
    expect(coordinateInputText({ lat: 40.7128, lng: -74.006 }, '40.7128N, 74.0060W')).toBe('40.7128N, 74.0060W');
    expect(coordinateInputText({ lat: 36.974072, lng: -121.999873 }, '  36.974072, -121.999873  ')).toBe('36.974072, -121.999873');
  });

  it('falls back to canonical text when there is none to keep', () => {
    expect(coordinateInputText({ lat: 36.974072, lng: -121.999873 })).toBe('36.974072, -121.999873');
    expect(coordinateInputText({ lat: 51.5, lng: -0.1 }, 'Santa Cruz')).toBe('51.500000, -0.100000');
  });
});

describe('extractCoordinates', () => {
  // Helper to check if a coordinate is in the result
  const hasCoord = (result: ReturnType<typeof extractCoordinates>, lat: number, lng: number, precision = 2) => {
    return result.some((c) => Math.abs(c.lat - lat) < Math.pow(10, -precision) && Math.abs(c.lng - lng) < Math.pow(10, -precision));
  };

  describe('Multiple decimal coordinates', () => {
    it('extracts two coordinates from a sentence', () => {
      const result = extractCoordinates('Meet at 40.7128, -74.0060 or 51.5074, -0.1278');
      expect(result).toHaveLength(2);
      expect(hasCoord(result, 40.7128, -74.006)).toBe(true);
      expect(hasCoord(result, 51.5074, -0.1278)).toBe(true);
    });

    it('extracts coordinates separated by text', () => {
      const result = extractCoordinates('First point: 35.6762, 139.6503. Second point: -33.8688, 151.2093');
      expect(result).toHaveLength(2);
      expect(hasCoord(result, 35.6762, 139.6503)).toBe(true);
      expect(hasCoord(result, -33.8688, 151.2093)).toBe(true);
    });

    it('extracts multiple coordinates on separate lines', () => {
      const result = extractCoordinates(`
        Location A: 40.7128, -74.0060
        Location B: 34.0522, -118.2437
        Location C: 51.5074, -0.1278
      `);
      expect(result).toHaveLength(3);
      expect(hasCoord(result, 40.7128, -74.006)).toBe(true);
      expect(hasCoord(result, 34.0522, -118.2437)).toBe(true);
      expect(hasCoord(result, 51.5074, -0.1278)).toBe(true);
    });
  });

  describe('Mixed formats', () => {
    it('extracts from Google Maps URL in text', () => {
      const result = extractCoordinates('Check out this place: https://www.google.com/maps?q=40.7128,-74.0060 and also 51.5074, -0.1278');
      expect(result).toHaveLength(2);
      expect(hasCoord(result, 40.7128, -74.006)).toBe(true);
      expect(hasCoord(result, 51.5074, -0.1278)).toBe(true);
    });

    it('extracts from OpenStreetMap URL in text', () => {
      const result = extractCoordinates('See https://www.openstreetmap.org/#map=15/40.7128/-74.0060');
      expect(result).toHaveLength(1);
      expect(hasCoord(result, 40.7128, -74.006)).toBe(true);
    });

    it('extracts DMS coordinates from text', () => {
      const result = extractCoordinates('The location is 40°42\'46"N 74°0\'22"W according to GPS');
      expect(result).toHaveLength(1);
      expect(hasCoord(result, 40.7128, -74.0061, 2)).toBe(true);
    });

    it('extracts coordinates with direction letters', () => {
      const result = extractCoordinates('Navigate to 40.7128N, 74.0060W');
      expect(result).toHaveLength(1);
      expect(hasCoord(result, 40.7128, -74.006)).toBe(true);
    });
  });

  describe('Edge cases', () => {
    it('returns empty array for empty string', () => {
      expect(extractCoordinates('')).toEqual([]);
    });

    it('returns empty array for null/undefined', () => {
      expect(extractCoordinates(null as unknown as string)).toEqual([]);
      expect(extractCoordinates(undefined as unknown as string)).toEqual([]);
    });

    it('returns empty array for text without coordinates', () => {
      expect(extractCoordinates('Hello world, this is a test message')).toEqual([]);
    });

    it('returns empty array for text with numbers that are not coordinates', () => {
      expect(extractCoordinates('The price is $123 and version is 2.0')).toEqual([]);
    });

    it('deduplicates identical coordinates', () => {
      const result = extractCoordinates('40.7128, -74.0060 and again 40.7128, -74.0060');
      expect(result).toHaveLength(1);
    });

    it('handles coordinates appearing multiple times in different formats', () => {
      const result = extractCoordinates('40.7128, -74.0060 or https://www.google.com/maps?q=40.7128,-74.0060');
      expect(result).toHaveLength(1); // Should deduplicate
    });
  });

  describe('Real-world message examples', () => {
    it('extracts from a typical chat message', () => {
      const result = extractCoordinates('Hey! Can you check these spots? 40.7128, -74.0060 (NYC) and 34.0522, -118.2437 (LA)');
      expect(result).toHaveLength(2);
    });

    it('extracts from Discord forwarded message format', () => {
      const discordMessage = `Forwarded
-23.4251057, -46.4748673 GRU
Image`;
      const result = extractCoordinates(discordMessage);
      expect(result).toHaveLength(1);
      expect(hasCoord(result, -23.4251057, -46.4748673)).toBe(true);
    });

    it('extracts from a list-style message', () => {
      const result = extractCoordinates(`
        Team locations:
        - Alice: 52.5200, 13.4050
        - Bob: 48.8566, 2.3522
        - Carol: 55.7558, 37.6173
      `);
      expect(result).toHaveLength(3);
      expect(hasCoord(result, 52.52, 13.405)).toBe(true); // Berlin
      expect(hasCoord(result, 48.8566, 2.3522)).toBe(true); // Paris
      expect(hasCoord(result, 55.7558, 37.6173)).toBe(true); // Moscow
    });

    it('extracts from coordinate pairs pasted from spreadsheet', () => {
      const result = extractCoordinates('40.7128\t-74.0060\n34.0522\t-118.2437');
      // Exactly two — the line break must not pair -74.0060 with 34.0522.
      expect(result).toHaveLength(2);
      expect(hasCoord(result, 40.7128, -74.006)).toBe(true);
      expect(hasCoord(result, 34.0522, -118.2437)).toBe(true);
    });

    it('does not invent coordinates across line breaks in a multi-pair list', () => {
      // Two coordinates per line, separated by a pipe. Earlier, the longitude
      // ending each line would pair with the next line's latitude when its
      // magnitude was ≤ 90, inventing phantom points.
      const list = ['-1.71010, -102.10575 | 22.33575, 42.32838', '-13.19497, 140.05406 | -15.74621, 5.66697', '-72.28739, 114.95720 | 2.71561, 144.29712'].join(
        '\n',
      );
      const result = extractCoordinates(list);
      expect(result).toHaveLength(6);
      // The phantom that used to appear: line 1's 42.32838 + line 2's -13.19497.
      expect(hasCoord(result, 42.32838, -13.19497)).toBe(false);
    });

    it('extracts from URL shared in message', () => {
      const result = extractCoordinates('Look at this! https://www.google.com/maps/place/Central+Park/@40.7829,-73.9654,15z Can you come?');
      expect(result).toHaveLength(1);
      expect(hasCoord(result, 40.7829, -73.9654)).toBe(true);
    });
  });

  describe('Long runs of whitespace', () => {
    // These used to backtrack explosively: 160 spaces after a number ran for over
    // 40 s. If this regresses the test hangs, it doesn't merely fail.
    const RUN = ' '.repeat(4000);

    it('reads through them', () => {
      expect(extractCoordinates(`1.5${RUN}x`)).toEqual([]);
      expect(extractCoordinates(`12.3456,${RUN}34.5678`)).toEqual([{ lat: 12.3456, lng: 34.5678 }]);
      expect(extractCoordinates(`12.3456${RUN}N,${RUN}34.5678${RUN}E`)).toEqual([{ lat: 12.3456, lng: 34.5678 }]);
      expect(extractCoordinates(`12,3456${RUN}x`)).toEqual([]);
    });

    it('survives one around a link', () => {
      const link = `https://example.com/${'a'.repeat(4000)}`;
      expect(extractCoordinates(`1.5 ${link} x`)).toEqual([]);
    });

    it('does not pair numbers across a link', () => {
      expect(extractCoordinates('12.3 https://example.com/x 45.6')).toEqual([]);
    });
  });

  describe('Words next to a coordinate', () => {
    it('does not read a word after a plain pair as a hemisphere', () => {
      const bridge = { lat: 12.3456, lng: 34.5678 };
      expect(extractCoordinates('12.3456, 34.5678 Wooden bridge')).toEqual([bridge]);
      expect(extractCoordinates('12.3456, 34.5678 w/ my brother')).toEqual([bridge]);
      expect(extractCoordinates('12.3456 34.5678 East side')).toEqual([bridge]);
    });

    it('does not read a word before a plain pair as a hemisphere', () => {
      expect(extractCoordinates('Bus 12.3456, 34.5678')).toEqual([{ lat: 12.3456, lng: 34.5678 }]);
      expect(extractCoordinates('Wien 48.2082, 16.3738')).toEqual([{ lat: 48.2082, lng: 16.3738 }]);
    });

    it('reads a letter on its own as a hemisphere, once', () => {
      expect(extractCoordinates('40.7128, 74.0060 W')).toEqual([{ lat: 40.7128, lng: -74.006 }]);
      expect(extractCoordinates('40.7128, 74.0060W')).toEqual([{ lat: 40.7128, lng: -74.006 }]);
      expect(extractCoordinates('33.8688 S, 151.2093 E')).toEqual([{ lat: -33.8688, lng: 151.2093 }]);
    });

    it('keeps a minus sign when a hemisphere letter follows', () => {
      expect(extractCoordinates('-12.34, 56.78 E')).toEqual([{ lat: -12.34, lng: 56.78 }]);
    });
  });

  describe('Whole numbers', () => {
    it('only count as a whole line', () => {
      expect(extractCoordinates('40, -74')).toEqual([{ lat: 40, lng: -74 }]);
      expect(extractCoordinates('(40, -74)')).toEqual([{ lat: 40, lng: -74 }]);
    });

    it('are not a coordinate inside a sentence', () => {
      expect(extractCoordinates('round 5, 30 km away')).toEqual([]);
      expect(extractCoordinates('Section 5, 30 W')).toEqual([]);
      expect(extractCoordinates('November 12, 2026')).toEqual([]);
    });

    it('still count with both direction letters', () => {
      expect(extractCoordinates('40N 74W')).toEqual([{ lat: 40, lng: -74 }]);
    });
  });

  describe('Decimal commas', () => {
    it('reads them with direction letters', () => {
      expect(extractCoordinates('48,85762° N, 2,29496° E')).toEqual([{ lat: 48.85762, lng: 2.29496 }]);
      expect(extractCoordinates('33,8688° S, 70,6693° W')).toEqual([{ lat: -33.8688, lng: -70.6693 }]);
    });

    it('reads them bare when four decimals make it unmistakable', () => {
      expect(extractCoordinates('48,8576 2,2949')).toEqual([{ lat: 48.8576, lng: 2.2949 }]);
      expect(extractCoordinates('48,8576; -2,2949')).toEqual([{ lat: 48.8576, lng: -2.2949 }]);
    });

    it('leaves thousands and lists alone', () => {
      expect(extractCoordinates('12,345 and 67,890 people')).toEqual([]);
      expect(extractCoordinates('12,345 67,890')).toEqual([]);
      expect(extractCoordinates('1,2345,6,7890')).toEqual([]);
    });
  });

  describe('Map links', () => {
    const PLACE = 'https://www.google.com/maps/place/Eiffel+Tower/@48.8500000,2.2900000,17z/data=!3m1!4b1!8m2!3d48.8583701!4d2.2944813';

    it('takes the pin of a place link, not the camera', () => {
      expect(extractCoordinates(`look ${PLACE}`)).toEqual([{ lat: 48.8583701, lng: 2.2944813 }]);
    });

    it('falls back to the camera when a link has no pin', () => {
      expect(extractCoordinates('https://www.google.com/maps/place/X/@48.85,2.29,17z')).toEqual([{ lat: 48.85, lng: 2.29 }]);
    });

    it('prefers a written coordinate to the camera of a link beside it', () => {
      expect(extractCoordinates('48.8583, 2.2944 https://www.google.com/maps/place/X/@48.85,2.29,17z')).toEqual([{ lat: 48.8583, lng: 2.2944 }]);
    });

    it('never reads digits out of an unrelated link', () => {
      expect(extractCoordinates('https://example.com/a/12.34,56.78/b')).toEqual([]);
    });
  });

  describe('Discord custom emoji', () => {
    it('ignores the id', () => {
      expect(extractCoordinates('<:5K:123456> 12.3456, 34.5678')).toEqual([{ lat: 12.3456, lng: 34.5678 }]);
      expect(extractCoordinates('<a:wave:10, 20.5>')).toEqual([]);
    });
  });

  describe('Order', () => {
    it('follows the line, whatever the format', () => {
      expect(extractCoordinates('https://www.google.com/maps?q=1.5,2.5 then 3.5, 4.5')).toEqual([
        { lat: 1.5, lng: 2.5 },
        { lat: 3.5, lng: 4.5 },
      ]);
      expect(extractCoordinates('3.5, 4.5 then https://www.google.com/maps?q=1.5,2.5')).toEqual([
        { lat: 3.5, lng: 4.5 },
        { lat: 1.5, lng: 2.5 },
      ]);
    });
  });

  describe('Plus codes', () => {
    const CENTRE = { lat: 47.0000625, lng: 8.0000625 };

    it('reads a full code in text, any case', () => {
      expect(extractCoordinates('8FVC2222+22')).toEqual([CENTRE]);
      expect(extractCoordinates('my spot: 8FVC2222+22 by the lake')).toEqual([CENTRE]);
      expect(extractCoordinates('8fvc2222+22')).toEqual([CENTRE]);
    });

    it('reads one with a place name after it', () => {
      expect(extractCoordinates('8FVC2222+22 Lucerne, Switzerland')).toEqual([CENTRE]);
    });

    it('reads one in a link, encoded or not', () => {
      expect(extractCoordinates('https://plus.codes/8FVC2222+22')).toEqual([CENTRE]);
      expect(extractCoordinates('plus.codes/8FVC2222+22')).toEqual([CENTRE]);
      expect(extractCoordinates('https://www.google.com/maps/place/8FVC2222%2B22')).toEqual([CENTRE]);
      expect(extractCoordinates('https://www.google.com/maps/search/?api=1&query=8FVC2222%2B22')).toEqual([CENTRE]);
    });

    it('prefers it to a camera, and a pin or written coordinate to it', () => {
      expect(extractCoordinates('https://www.google.com/maps/place/8FVC2222%2B22/@47.1,8.1,15z')).toEqual([CENTRE]);
      expect(extractCoordinates('https://www.google.com/maps/place/8FVC2222%2B22/data=!3d47.5!4d8.5')).toEqual([{ lat: 47.5, lng: 8.5 }]);
      expect(extractCoordinates('47.00011, 8.00012 8FVC2222+22')).toEqual([{ lat: 47.00011, lng: 8.00012 }]);
    });

    it('reads one per line', () => {
      expect(extractCoordinates('8FVC2222+22\n9C3XGV22+22')).toHaveLength(2);
    });

    it('never guesses a short code, which needs a reference point', () => {
      expect(extractCoordinates('9G8F+6X')).toEqual([]);
      expect(extractCoordinates('9G8F+6X Zürich, Switzerland')).toEqual([]);
      expect(extractCoordinates('https://www.google.com/maps/search/9G8F%2B6X')).toEqual([]);
    });

    it('ignores what only looks like one', () => {
      expect(extractCoordinates('7FG49Q00+')).toEqual([]); // padded area code
      expect(extractCoordinates('XXXXXXXX+XX')).toEqual([]); // past the poles
      expect(extractCoordinates('A8FVC2222+22')).toEqual([]); // part of a longer word
      expect(extractCoordinates('2+2=4')).toEqual([]);
    });
  });

  describe('Pasted round announcement', () => {
    it('finds only the header coordinate, not digits from the links', () => {
      const result = extractCoordinates(ROUND_ANNOUNCEMENT);
      expect(result).toEqual([{ lat: 36.974072, lng: -121.999873 }]);
    });
  });

  describe('Multiple URLs', () => {
    it('extracts from multiple Google Maps URLs', () => {
      const result = extractCoordinates(`
        First: https://www.google.com/maps?q=40.7128,-74.0060
        Second: https://www.google.com/maps?q=51.5074,-0.1278
      `);
      expect(result).toHaveLength(2);
    });

    it('extracts from mixed URL types', () => {
      const result = extractCoordinates(`
        Google: https://www.google.com/maps/@40.7128,-74.0060,15z
        OSM: https://www.openstreetmap.org/#map=15/51.5074/-0.1278
      `);
      expect(result).toHaveLength(2);
    });
  });
});
