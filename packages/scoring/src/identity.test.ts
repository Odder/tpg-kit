import { describe, it, expect } from 'vitest';
import { normalizeName, bestMatch, resolvePlayer, suggestMatches, competitorKey, displayName, type IdentityLike, type MatchCandidate } from './identity';

describe('normalizeName', () => {
  it('folds Cyrillic homoglyphs (visually identical) to Latin', () => {
    // "Tоvа" with a Cyrillic о (U+043E) and а (U+0430).
    expect(normalizeName('Tоvа')).toBe('tova');
  });

  it('transliterates Cyrillic letters phonetically', () => {
    expect(normalizeName('ш')).toBe('sh');
    expect(normalizeName('щ')).toBe('shch');
    expect(normalizeName('г')).toBe('g');
    expect(normalizeName('п')).toBe('p');
    expect(normalizeName('э')).toBe('e');
  });

  it('transliterates Greek letters phonetically', () => {
    expect(normalizeName('ω')).toBe('o');
    expect(normalizeName('η')).toBe('i');
    expect(normalizeName('γ')).toBe('g');
  });

  it('lets a Cyrillic-spelled name match its Latin transliteration', () => {
    // A player who writes "Шема" one round and "Shema" the next is the SAME
    // person — phonetic transliteration unifies them (the old visual scheme
    // folded ш→w, giving "wema", which matched neither the Latin spelling nor
    // the person, and collided with an unrelated "Wema").
    expect(normalizeName('Шема')).toBe('shema');
    expect(normalizeName('Шема')).toBe(normalizeName('Shema'));
    expect(normalizeName('Гуро')).toBe(normalizeName('Guro'));
  });

  it('strips trailing emoji, diacritics, punctuation, full-width', () => {
    expect(normalizeName('Tova 🔥')).toBe('tova');
    expect(normalizeName('Pébblin!')).toBe('pebblin');
    expect(normalizeName('ＴＯＶＡ')).toBe('tova');
  });

  it('returns empty for names with no Latin-ish content', () => {
    expect(normalizeName('日本語')).toBe('');
  });
});

describe('bestMatch', () => {
  const cands: MatchCandidate[] = [
    { id: 'p1', norm: 'vandelio' },
    { id: 'p2', norm: 'pebblin' },
    { id: 'p3', norm: 'vosk' },
  ];

  it('returns exact for an equal key', () => {
    expect(bestMatch('pebblin', cands)).toEqual({ id: 'p2', confidence: 'exact' });
  });

  it('returns fuzzy for a small edit', () => {
    expect(bestMatch('vandelo', cands)).toEqual({ id: 'p1', confidence: 'fuzzy' });
  });

  it('does not fuzzy-match very short keys', () => {
    expect(bestMatch('vask', [{ id: 'x', norm: 'vosk' }])).toBeNull();
  });

  it('refuses to guess between two equally-close candidates', () => {
    expect(
      bestMatch('catherine', [
        { id: 'a', norm: 'katherine' },
        { id: 'b', norm: 'catharine' },
      ]),
    ).toBeNull();
  });

  it('does not treat two keys of the SAME candidate as ambiguous rivals', () => {
    // p1 appears under a nickname and an alias, both one edit away — still p1.
    const match = bestMatch('tovah', [
      { id: 'p1', norm: 'tova' },
      { id: 'p1', norm: 'tovaa' },
    ]);
    expect(match).toEqual({ id: 'p1', confidence: 'fuzzy' });
  });
});

describe('suggestMatches', () => {
  const players: IdentityLike[] = [
    { id: 'p1', nickname: 'gribble0' },
    { id: 'p2', nickname: 'Halvard' },
    { id: 'p3', nickname: 'Gribble', username: 'gribble_real' }, // the freshly-minted new player
    { id: 'p4', nickname: 'Pebblin' },
  ];

  it('suggests a near-miss existing player ("Gribble" → "gribble0")', () => {
    // Exclude p3 (the entry’s own just-minted player); gribble0 is the obvious pick.
    expect(suggestMatches('Gribble', players, 'p3')).toContain('p1');
  });

  it('excludes the entry’s own id and never suggests unrelated names', () => {
    const out = suggestMatches('Gribble', players, 'p3');
    expect(out).not.toContain('p3');
    expect(out).not.toContain('p2'); // Halvard is nowhere near
    expect(out).not.toContain('p4'); // Pebblin is nowhere near
  });

  it('returns nothing for a too-short or unmatched name', () => {
    expect(suggestMatches('xy', players)).toEqual([]);
    expect(suggestMatches('Zzzqqq', players)).toEqual([]);
  });

  it('offers a loose near-miss ("KVLN47" → "KV46")', () => {
    const out = suggestMatches('KVLN47', [{ id: 'b1', nickname: 'KV46' }, ...players]);
    expect(out).toContain('b1');
  });
});

describe('resolvePlayer', () => {
  const players: IdentityLike[] = [
    { id: 'p1', username: 'tova_42', nickname: 'Tova', aliases: ['Tova the Great'] },
    { id: 'p2', username: 'pebblin', nickname: 'Pebblin 🥬' },
    { id: 'p3', nickname: 'Vosk' }, // paste-only, no username yet
  ];

  it('matches a username exactly (a bot’s happy path)', () => {
    expect(resolvePlayer('tova_42', 'username', players)).toEqual({ id: 'p1', confidence: 'username' });
  });

  it('never fuzzy-matches against the username FIELD, but may still land via the nickname pipeline (flagged fuzzy)', () => {
    // "tova_4" is one edit off the handle "tova_42" — that must NOT silently
    // resolve as a username match. It does fold near the nickname "Tova",
    // which resolves fuzzily and is surfaced for review.
    expect(resolvePlayer('tova_4', 'username', players)).toEqual({ id: 'p1', confidence: 'fuzzy' });
  });

  it('in handle mode, an exact nickname still matches (old nickname-only registries)', () => {
    // The "Larkspur" case: the registry row has no username, the context is set to
    // handle mapping, and a submission arrives under the exact same name.
    // Matching by name beats minting a duplicate player.
    expect(resolvePlayer('vosk', 'username', players)).toEqual({ id: 'p3', confidence: 'exact' });
    expect(resolvePlayer('VOSK', 'username', players)).toEqual({ id: 'p3', confidence: 'exact' });
  });

  it('is case- and @-insensitive on usernames', () => {
    expect(resolvePlayer('@Pebblin', 'username', players)).toEqual({ id: 'p2', confidence: 'username' });
  });

  it('matches a nickname exactly, folding homoglyphs and emoji', () => {
    expect(resolvePlayer('Tоvа', 'nickname', players)).toEqual({ id: 'p1', confidence: 'exact' });
    // Vosk is paste-only (no username), so this exercises the pure nickname path.
    expect(resolvePlayer('vosk', 'nickname', players)).toEqual({ id: 'p3', confidence: 'exact' });
  });

  it('prefers a username match when a nickname happens to equal a known username', () => {
    // p2's username IS "pebblin" — the higher-confidence path wins.
    expect(resolvePlayer('Pebblin', 'nickname', players)).toEqual({ id: 'p2', confidence: 'username' });
  });

  it('matches a known alias exactly', () => {
    expect(resolvePlayer('tova the great', 'nickname', players)).toEqual({ id: 'p1', confidence: 'exact' });
  });

  it('falls back to fuzzy for a nickname typo', () => {
    expect(resolvePlayer('Tovah', 'nickname', players)).toEqual({ id: 'p1', confidence: 'fuzzy' });
  });

  it('resolves a pasted username even in nickname mode', () => {
    expect(resolvePlayer('tova_42', 'nickname', players)).toEqual({ id: 'p1', confidence: 'username' });
  });

  it('returns none for an unknown name (caller mints a provisional player)', () => {
    expect(resolvePlayer('Qwopper', 'nickname', players)).toEqual({ id: null, confidence: 'none' });
  });
});

describe('competitorKey', () => {
  it('keys on ids, order-independent', () => {
    expect(competitorKey(['b', 'a'])).toBe(competitorKey(['a', 'b']));
  });

  it('is stable regardless of a member’s changing nickname (keys are ids)', () => {
    // Same two player ids → same key, whatever they’re called this round.
    expect(competitorKey(['p1', 'p2'])).toBe('p1|p2');
  });

  it('ignores blanks', () => {
    expect(competitorKey(['p1', '', '  '])).toBe('p1');
  });
});

describe('displayName', () => {
  it('prefers nickname, then username, then fallback', () => {
    expect(displayName({ id: 'p1', username: 'u', nickname: 'player-a' })).toBe('player-a');
    expect(displayName({ id: 'p1', username: 'u' })).toBe('u');
    expect(displayName(undefined, 'fallback')).toBe('fallback');
  });
});
