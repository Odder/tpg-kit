import { describe, it, expect } from 'vitest';
import { normalizeName, matchRosterName, applyRosterToMessages } from './roster-match';
import type { ParsedThreadMessage, SubmissionEntry } from './types';
import type { Coordinate } from '@tpg-kit/base';

const ROSTER = ['Tova', 'Pebblin', 'Vosk', 'Vandelio'];

describe('normalizeName', () => {
  it('folds Cyrillic look-alikes to Latin', () => {
    // "Tоvа" with a Cyrillic о (U+043E) and а (U+0430).
    expect(normalizeName('Tоvа')).toBe('tova');
  });

  it('strips trailing emoji and icons', () => {
    expect(normalizeName('Tova 🔥')).toBe('tova');
    expect(normalizeName('Vosk 🌍✈️')).toBe('vosk');
  });

  it('strips diacritics and punctuation', () => {
    expect(normalizeName('Pébblin!')).toBe('pebblin');
  });

  it('folds compatibility characters (superscripts, full-width)', () => {
    expect(normalizeName('ＴＯＶＡ')).toBe('tova');
  });

  it('returns empty for names with no Latin-ish content', () => {
    expect(normalizeName('日本語')).toBe('');
  });
});

describe('matchRosterName', () => {
  it('matches identical names exactly', () => {
    expect(matchRosterName('Tova', ROSTER)).toEqual({ name: 'Tova', confidence: 'exact' });
  });

  it('matches Cyrillic homoglyphs as exact', () => {
    expect(matchRosterName('Tоvа', ROSTER)).toEqual({ name: 'Tova', confidence: 'exact' });
  });

  it('matches a name with a trailing emoji as exact', () => {
    expect(matchRosterName('Pebblin 🥬', ROSTER)).toEqual({ name: 'Pebblin', confidence: 'exact' });
  });

  it('matches a small misspelling as fuzzy', () => {
    expect(matchRosterName('Vandelo', ROSTER)).toEqual({ name: 'Vandelio', confidence: 'fuzzy' });
  });

  it('does not match an unrelated name', () => {
    expect(matchRosterName('Qwopper', ROSTER)).toBeNull();
  });

  it('does not fuzzy-match very short names (too risky)', () => {
    // "Vask" and "Vosk" are one edit apart but plainly different people.
    expect(matchRosterName('Vask', ['Vosk'])).toBeNull();
  });

  it('refuses to guess between two equally-close roster names', () => {
    // "Catherine" is one edit from both spellings — ambiguous, so no match.
    expect(matchRosterName('Catherine', ['Katherine', 'Catharine'])).toBeNull();
  });

  it('ignores an empty roster', () => {
    expect(matchRosterName('Tova', [])).toBeNull();
  });
});

// ─── applyRosterToMessages ───

let nextId = 0;
function msg(entries: SubmissionEntry[], opts: Partial<ParsedThreadMessage> = {}): ParsedThreadMessage {
  return {
    id: `m${nextId++}`,
    username: 'host',
    timestamp: '',
    body: '',
    imageUrls: [],
    hasImageIndicator: false,
    fingerprint: `f${nextId}`,
    entries,
    excluded: false,
    reviewed: false,
    ...opts,
  };
}
function entry(player: string, over: Partial<SubmissionEntry> = {}): SubmissionEntry {
  const coord: Coordinate = { lat: 0, lng: 0 };
  return { playerId: player, player, coord, sourceLine: 'x', viaMention: false, ...over };
}

describe('applyRosterToMessages', () => {
  it('snaps a homoglyph submission to the roster spelling and records the original', () => {
    const original = 'Tоvа';
    const [out] = applyRosterToMessages([msg([entry(original)])], ROSTER);
    expect(out.entries[0].player).toBe('Tova');
    expect(out.entries[0].autoMatchedFrom).toBe(original);
  });

  it('leaves an already-correct name untouched (no flag)', () => {
    const [out] = applyRosterToMessages([msg([entry('Tova')])], ROSTER);
    expect(out.entries[0].player).toBe('Tova');
    expect(out.entries[0].autoMatchedFrom).toBeUndefined();
  });

  it('does not touch reviewed messages', () => {
    const [out] = applyRosterToMessages([msg([entry('Tоvа')], { reviewed: true })], ROSTER);
    expect(out.entries[0].player).toBe('Tоvа');
  });

  it('does not touch manually corrected entries', () => {
    const [out] = applyRosterToMessages([msg([entry('Tоvа', { corrected: true })])], ROSTER);
    expect(out.entries[0].player).toBe('Tоvа');
  });

  it('re-running against a new roster re-matches from the original, not the prior rename', () => {
    const original = 'Tovaa';
    const first = applyRosterToMessages([msg([entry(original)])], ['Tova']);
    expect(first[0].entries[0].player).toBe('Tova');
    // New roster spells it differently — should re-derive from "Tovaa", not "Tova".
    const second = applyRosterToMessages(first, ['Tovah']);
    expect(second[0].entries[0].player).toBe('Tovah');
    expect(second[0].entries[0].autoMatchedFrom).toBe(original);
  });

  it('reverts to the original name when the roster no longer matches', () => {
    const original = 'Tovaa';
    const first = applyRosterToMessages([msg([entry(original)])], ['Tova']);
    const reverted = applyRosterToMessages(first, ['Pebblin']);
    expect(reverted[0].entries[0].player).toBe(original);
    expect(reverted[0].entries[0].autoMatchedFrom).toBeUndefined();
  });

  it('is a no-op for an empty roster', () => {
    const input = [msg([entry('Tоvа')])];
    expect(applyRosterToMessages(input, [])).toBe(input);
  });
});
