import { describe, expect, it } from 'vitest';
import { redirectHref } from './redirect';

describe('redirectHref', () => {
  it('keeps the query string and the hash', () => {
    expect(redirectHref('/analysis/pinpoint', { search: '?s=abc&x=1', hash: '#map' })).toBe('/analysis/pinpoint?s=abc&x=1#map');
  });

  it('keeps either one alone', () => {
    expect(redirectHref('/b', { search: '?s=abc', hash: '' })).toBe('/b?s=abc');
    expect(redirectHref('/b', { search: '', hash: '#top' })).toBe('/b#top');
  });

  it('adds nothing when there is neither', () => {
    expect(redirectHref('/b', { search: '', hash: '' })).toBe('/b');
  });
});
