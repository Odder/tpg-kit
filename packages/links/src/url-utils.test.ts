// Characterisation tests: they pin what url-utils.ts does today.
// Hosts are example.invalid and the non-Discord image hosts the file knows.

import { describe, expect, it } from 'vitest';
import { isImageUrl, isUrl } from './url-utils';

describe('isUrl', () => {
  it('takes one http(s) URL, any case, trimmed', () => {
    expect(isUrl('https://example.invalid/a')).toBe(true);
    expect(isUrl('http://example.invalid')).toBe(true);
    expect(isUrl('HTTPS://EXAMPLE.INVALID/A')).toBe(true);
    expect(isUrl('  https://example.invalid/a  ')).toBe(true);
  });

  it('refuses other schemes, bare hosts, spaces inside and an empty host', () => {
    expect(isUrl('ftp://example.invalid/a')).toBe(false);
    expect(isUrl('example.invalid/a')).toBe(false);
    expect(isUrl('https://example.invalid/a b')).toBe(false);
    expect(isUrl('see https://example.invalid/a')).toBe(false);
    expect(isUrl('https://')).toBe(false);
    expect(isUrl('')).toBe(false);
  });
});

describe('isImageUrl', () => {
  it('takes the image extensions, with a query or a fragment after them', () => {
    for (const ext of ['jpg', 'jpeg', 'png', 'gif', 'webp', 'avif', 'bmp', 'svg', 'PNG', 'Jpg']) {
      expect(isImageUrl(`https://example.invalid/a.${ext}`)).toBe(true);
    }
    expect(isImageUrl('https://example.invalid/a.png?ex=1&hm=2')).toBe(true);
    expect(isImageUrl('https://example.invalid/a.png#top')).toBe(true);
  });

  it('refuses an extension that is only part of the path', () => {
    expect(isImageUrl('https://example.invalid/a.png.txt')).toBe(false);
    expect(isImageUrl('https://example.invalid/a.pngx')).toBe(false);
    expect(isImageUrl('https://example.invalid/a.png/b')).toBe(false);
    expect(isImageUrl('https://example.invalid/png')).toBe(false);
  });

  it('takes the known image hosts by hostname, in any case, without an extension', () => {
    expect(isImageUrl('https://i.imgur.com/abc')).toBe(true);
    expect(isImageUrl('https://imgur.com/abc')).toBe(true);
    expect(isImageUrl('https://I.IMGUR.COM/abc')).toBe(true);
    expect(isImageUrl('https://i.redd.it/abc')).toBe(true);
    expect(isImageUrl('https://pbs.twimg.com/media/abc')).toBe(true);
  });

  it('refuses look-alike hosts and anything that is not a URL', () => {
    expect(isImageUrl('https://www.imgur.com/abc')).toBe(false);
    expect(isImageUrl('https://imgur.com.example.invalid/abc')).toBe(false);
    expect(isImageUrl('https://example.invalid/abc')).toBe(false);
    expect(isImageUrl('example.invalid/a.png')).toBe(false);
    expect(isImageUrl('not a url')).toBe(false);
    expect(isImageUrl('')).toBe(false);
  });
});
