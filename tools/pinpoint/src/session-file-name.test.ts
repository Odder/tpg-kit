// The name the JSON export is saved under: the photo's name and the local date and time.
import { describe, expect, it } from 'vitest';
import { sessionFileName } from './pinpoint/types';

// Built from local parts, so the test reads the same in any timezone.
const NOW = new Date(2030, 2, 4, 9, 5);

describe('sessionFileName', () => {
  it("has the photo's name, without its extension, and the local date and time", () => {
    expect(sessionFileName('harbour.view.jpg', NOW)).toBe('pinpoint-harbour.view-2030-03-04-0905.json');
  });

  it('has just the date and time when no photo is open', () => {
    expect(sessionFileName(undefined, NOW)).toBe('pinpoint-2030-03-04-0905.json');
  });
});
