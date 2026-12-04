import { describe, expect, it } from 'vitest';
import { oneLine } from './points';

describe('oneLine', () => {
  it('joins the lines of a name with one space', () => {
    expect(oneLine('Old\n  Mill\r\n')).toBe('Old Mill');
    expect(oneLine('A B C')).toBe('A B C');
  });

  it('leaves a one-line name exactly as it is', () => {
    expect(oneLine(' Route 2089, km 0 ')).toBe(' Route 2089, km 0 ');
    expect(oneLine('Route 2089\nkm 0')).toBe('Route 2089 km 0');
  });
});
