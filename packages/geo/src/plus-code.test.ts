import { describe, it, expect } from 'vitest';
import { decodePlusCode, plusCode, plusCodeUrl } from './plus-code';

describe('plusCode', () => {
  it('matches Open Location Code reference vectors', () => {
    expect(plusCode(20.375, 2.775, 6)).toBe('7FG49Q00+');
    expect(plusCode(20.3700625, 2.7821875, 10)).toBe('7FG49QCJ+2V');
    expect(plusCode(47.0000625, 8.0000625, 10)).toBe('8FVC2222+22');
    expect(plusCode(-41.2730625, 174.7859375, 10)).toBe('4VCPPQGP+Q9');
  });

  it('defaults to an 11-digit code with a plus.codes URL', () => {
    const c = plusCode(47.0000625, 8.0000625);
    expect(c.startsWith('8FVC2222+22')).toBe(true);
    expect(c.length).toBe(12); // 8 digits + '+' + 3
    expect(plusCodeUrl(47.0000625, 8.0000625)).toBe(`https://plus.codes/${c}`);
  });
});

describe('decodePlusCode', () => {
  it('finds the centre of the cell, per the reference vectors', () => {
    expect(decodePlusCode('7FG49QCJ+2V')).toEqual({ lat: 20.3700625, lng: 2.7821875 });
    expect(decodePlusCode('8FVC2222+22')).toEqual({ lat: 47.0000625, lng: 8.0000625 });
    expect(decodePlusCode('4VCPPQGP+Q9')?.lat).toBeCloseTo(-41.2730625, 9);
    expect(decodePlusCode('4VCPPQGP+Q9')?.lng).toBeCloseTo(174.7859375, 9);
  });

  it('round-trips with the encoder at every precision, in every hemisphere', () => {
    const spots = [
      [55.676098, 12.568337],
      [-33.8688, 151.2093],
      [40.7128, -74.006],
      [-54.8019, -68.303],
      [0.0001, -0.0001],
      [89.9999, 179.9999],
      [-89.9999, -179.9999],
    ];
    for (const [lat, lng] of spots) {
      for (let length = 10; length <= 15; length++) {
        const code = plusCode(lat, lng, length);
        const centre = decodePlusCode(code)!;
        expect(plusCode(centre.lat, centre.lng, length)).toBe(code);
        // Inside the 10-digit cell (1/8000° across), whatever the precision.
        expect(Math.abs(centre.lat - lat)).toBeLessThan(1 / 8000);
        expect(Math.abs(centre.lng - lng)).toBeLessThan(1 / 8000);
      }
    }
  });

  it('ignores case and digits past the 15th', () => {
    expect(decodePlusCode('7fg49qcj+2v')).toEqual(decodePlusCode('7FG49QCJ+2V'));
    const code = plusCode(55.676098, 12.568337, 15);
    expect(decodePlusCode(`${code}222`)).toEqual(decodePlusCode(code));
  });

  it('refuses anything that is not a full code', () => {
    expect(decodePlusCode('9G8F+6X')).toBeNull(); // short: needs a reference point
    expect(decodePlusCode('7FG49Q00+')).toBeNull(); // padded area code
    expect(decodePlusCode('8FVC9G8F+')).toBeNull(); // 8 digits: a 275 m area
    expect(decodePlusCode('XXXXXXXX+XX')).toBeNull(); // past the poles
    expect(decodePlusCode('8XVC9G8F+6X')).toBeNull(); // past the antimeridian
    expect(decodePlusCode('8FVC9G8A+6X')).toBeNull(); // A is not in the alphabet
    expect(decodePlusCode('')).toBeNull();
  });
});
