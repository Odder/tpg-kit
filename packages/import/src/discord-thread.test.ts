import { describe, it, expect } from 'vitest';
import { parseThreadText, extractEntries, parseThread, messageFingerprint } from './discord-thread';

describe('parseThreadText', () => {
  it('splits messages on Username — timestamp headers', () => {
    const text = ['player-a — Today at 2:47 PM', '48.8584, 2.2945', 'Image', 'OtherGuy — 6/11/26, 2:50 PM', "here's mine 40.7128, -74.0060"].join('\n');

    const messages = parseThreadText(text);
    expect(messages).toHaveLength(2);
    expect(messages[0].username).toBe('player-a');
    expect(messages[0].timestamp).toBe('Today at 2:47 PM');
    expect(messages[0].hasImageIndicator).toBe(true);
    expect(messages[1].username).toBe('OtherGuy');
    expect(messages[1].hasImageIndicator).toBe(false);
    expect(messages[1].body).toContain('40.7128');
  });

  it('handles 24h timestamps and bare times', () => {
    const messages = parseThreadText('Anna — 14:03\n12.5, 13.5');
    expect(messages).toHaveLength(1);
    expect(messages[0].username).toBe('Anna');
  });

  it('strips badges from usernames', () => {
    const messages = parseThreadText('Bob :crown: — Today at 1:00 PM\n1.5, 2.5');
    expect(messages[0].username).toBe('Bob');
  });

  it('does not treat an em dash inside a sentence as a header', () => {
    const text = ['Anna — 2:00 PM', 'this — is just prose with no time', '5.5, 6.5'].join('\n');
    const messages = parseThreadText(text);
    expect(messages).toHaveLength(1);
    expect(messages[0].body).toContain('just prose');
  });

  it('treats image filename lines as image indicators', () => {
    const messages = parseThreadText('Cara — 3:30 PM\nIMG_2041.jpg\n7.5, 8.5');
    expect(messages[0].hasImageIndicator).toBe(true);
  });

  // ── Compact mode ("[2:47 PM]Username …") ──

  it('splits messages on compact "[time]Username" headers with the body below', () => {
    const text = ['[2:47 PM]player-a', '48.8584, 2.2945', 'Image', '[14:50]OtherGuy', '40.7128, -74.0060'].join('\n');

    const messages = parseThreadText(text);
    expect(messages).toHaveLength(2);
    expect(messages[0].username).toBe('player-a');
    expect(messages[0].timestamp).toBe('2:47 PM');
    expect(messages[0].hasImageIndicator).toBe(true);
    expect(messages[1].username).toBe('OtherGuy');
    expect(messages[1].body).toContain('40.7128');
  });

  it('splits an inline compact body off the username at the first coordinate', () => {
    const messages = parseThreadText('[2:47 PM]player-a 48.8584, 2.2945');
    expect(messages).toHaveLength(1);
    expect(messages[0].username).toBe('player-a');
    expect(messages[0].body).toContain('48.8584');
  });

  it('handles a compact time on its own line with the username following', () => {
    const messages = parseThreadText('[2:47 PM]\nplayer-a\n48.8584, 2.2945');
    expect(messages).toHaveLength(1);
    expect(messages[0].username).toBe('player-a');
    expect(messages[0].timestamp).toBe('2:47 PM');
    expect(messages[0].body).toContain('48.8584');
  });

  it('does not mistake a coordinate line after a lone compact time for a username', () => {
    const messages = parseThreadText(['[2:00 PM]Anna', 'first guess', '[2:05 PM]', '10.5, 20.5'].join('\n'));
    expect(messages).toHaveLength(1);
    expect(messages[0].username).toBe('Anna');
    expect(messages[0].body).toContain('10.5');
  });

  it('keeps a bracketed time mid-message as body when a coordinate follows it', () => {
    const messages = parseThreadText('Anna — 2:00 PM\n[2:30 PM]48.85, 2.29');
    expect(messages).toHaveLength(1);
    expect(messages[0].username).toBe('Anna');
    expect(messages[0].body).toContain('48.85');
  });

  it('parses a mixed cozy + compact paste', () => {
    const messages = parseThreadText(['Anna — Today at 2:00 PM', '1.5, 2.5', '[2:05 PM]Bob', '3.5, 4.5'].join('\n'));
    expect(messages).toHaveLength(2);
    expect(messages[0].username).toBe('Anna');
    expect(messages[1].username).toBe('Bob');
  });
});

describe('extractEntries', () => {
  it('attributes plain coordinates to the author', () => {
    const entries = extractEntries('Author', '48.8584, 2.2945');
    expect(entries).toHaveLength(1);
    expect(entries[0].player).toBe('Author');
    expect(entries[0].viaMention).toBe(false);
    expect(entries[0].coord.lat).toBeCloseTo(48.8584);
  });

  it('gives a mentioned player the coordinate on the same line', () => {
    const entries = extractEntries('Author', '@Partner 10.5, 20.5\n30.5, 40.5');
    expect(entries).toHaveLength(2);
    const partner = entries.find((e) => e.player === 'Partner');
    expect(partner?.viaMention).toBe(true);
    expect(partner?.coord.lat).toBeCloseTo(10.5);
    const author = entries.find((e) => e.player === 'Author');
    expect(author?.coord.lat).toBeCloseTo(30.5);
  });

  it('lets a mention claim the coordinate on the following line', () => {
    const entries = extractEntries('Author', 'my partner is @player-c\n10.5, 20.5\nme: 30.5, 40.5');
    const mentioned = entries.find((e) => e.player === 'player-c');
    expect(mentioned?.coord.lat).toBeCloseTo(10.5);
    const author = entries.find((e) => e.player === 'Author');
    expect(author?.coord.lat).toBeCloseTo(30.5);
  });

  it('dedupes identical coordinates for the same player', () => {
    const entries = extractEntries('Author', '10.5, 20.5\n10.5, 20.5');
    expect(entries).toHaveLength(1);
  });

  it('does not read the @ of a map link as a mention', () => {
    const entries = extractEntries('Author', 'https://www.google.com/maps/place/Foo/@12.30,34.50,17z/data=!3m1!4b1!8m2!3d12.3456!4d34.5678');
    expect(entries).toHaveLength(1);
    expect(entries[0].player).toBe('Author');
    expect(entries[0].viaMention).toBe(false);
    expect(entries[0].coord).toEqual({ lat: 12.3456, lng: 34.5678 });
  });

  it('does not read an email address or a bare @coordinate as a mention', () => {
    expect(extractEntries('Author', 'me@mail.com 10.5, 20.5')[0].player).toBe('Author');
    expect(extractEntries('Author', '@10.5, 20.5')[0].player).toBe('Author');
  });

  it('ends a mention at the link after it', () => {
    const entries = extractEntries('Author', '@player-c https://www.google.com/maps?q=10.5,20.5');
    expect(entries).toEqual([expect.objectContaining({ player: 'player-c', viaMention: true, coord: { lat: 10.5, lng: 20.5 } })]);
  });

  it('gives a mentioned player the plus code on the same line', () => {
    const entries = extractEntries('Author', '@player-c Example 8FVC2222+22');
    expect(entries).toHaveLength(1);
    expect(entries[0].player).toBe('player-c Example');
    expect(entries[0].viaMention).toBe(true);
    expect(entries[0].coord.lat).toBeCloseTo(47.0000625, 7);
  });

  it('keeps one entry for a coordinate followed by a name that starts with a compass letter', () => {
    const entries = extractEntries('Author', '12.3456, 34.5678 Wooden bridge');
    expect(entries).toHaveLength(1);
    expect(entries[0].coord).toEqual({ lat: 12.3456, lng: 34.5678 });
  });

  it('survives a message built to stall the parser', () => {
    const run = ' '.repeat(4000);
    expect(extractEntries('Author', `1.5${run}x`)).toEqual([]);
    expect(extractEntries('Author', `@player-c${run}x${run}`)).toEqual([]);
  });

  it('makes no entry from chat that happens to hold two numbers', () => {
    expect(extractEntries('Author', 'round 5, 30 km away')).toEqual([]);
  });

  it('keeps the source line for grounding', () => {
    const entries = extractEntries('Author', 'guess: 10.5, 20.5 (near the lake)');
    expect(entries[0].sourceLine).toContain('near the lake');
  });
});

describe('coordinate formats', () => {
  it('parses degree-symbol decimal with direction letters', () => {
    const entries = extractEntries('Author', 'my guess: 4.51918° N, 172.60955° E');
    expect(entries).toHaveLength(1);
    expect(entries[0].coord.lat).toBeCloseTo(4.51918);
    expect(entries[0].coord.lng).toBeCloseTo(172.60955);
  });

  it('parses degree-symbol with W/S directions', () => {
    const entries = extractEntries('Author', '28.58920° N, 61.09212° W');
    expect(entries).toHaveLength(1);
    expect(entries[0].coord.lat).toBeCloseTo(28.5892);
    expect(entries[0].coord.lng).toBeCloseTo(-61.09212);
  });

  it('parses decimal commas', () => {
    const entries = extractEntries('Author', '48,85762° N, 2,29496° E');
    expect(entries).toHaveLength(1);
    expect(entries[0].coord).toEqual({ lat: 48.85762, lng: 2.29496 });
  });
});

describe('plus codes in a pasted thread', () => {
  it('splits a compact header at an inline plus code', () => {
    const messages = parseThreadText('[2:47 PM]player-a 8FVC2222+22');
    expect(messages[0].username).toBe('player-a');
    expect(messages[0].body).toBe('8FVC2222+22');
  });

  it('does not take a plus code after a lone compact time for a username', () => {
    const messages = parseThreadText('[2:00 PM]Anna\nfirst\n[2:05 PM]\n8FVC2222+22');
    expect(messages).toHaveLength(1);
    expect(messages[0].username).toBe('Anna');
    expect(messages[0].body).toContain('8FVC2222+22');
  });
});

describe('parseThread', () => {
  it('falls back to text parsing and attributes entries', () => {
    const messages = parseThread({
      text: 'player-a — Today at 2:47 PM\n48.8584, 2.2945\nImage',
    });
    expect(messages).toHaveLength(1);
    expect(messages[0].entries).toHaveLength(1);
    expect(messages[0].excluded).toBe(false);
    expect(messages[0].reviewed).toBe(false);
    expect(messages[0].id).toBeTruthy();
    expect(messages[0].fingerprint).toBeTruthy();
  });
});

describe('messageFingerprint', () => {
  it('is stable across re-imports of the same message', () => {
    expect(messageFingerprint('player-a', '48.8584, 2.2945\nImage')).toBe(messageFingerprint('player-a', '48.8584, 2.2945\nImage'));
  });

  it('ignores image placeholder lines (text paste vs HTML paste agree)', () => {
    expect(messageFingerprint('player-a', '48.8584, 2.2945\nImage')).toBe(messageFingerprint('player-a', '48.8584, 2.2945'));
  });

  it('differs per author and per content', () => {
    expect(messageFingerprint('A', '1.5, 2.5')).not.toBe(messageFingerprint('B', '1.5, 2.5'));
    expect(messageFingerprint('A', '1.5, 2.5')).not.toBe(messageFingerprint('A', '3.5, 4.5'));
  });
});
