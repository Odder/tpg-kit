/**
 * Match submitted player names against the host's expected roster.
 *
 * Discord display names rarely match the roster exactly: people swap in
 * Cyrillic/Greek look-alike letters ("wowа" with a Cyrillic а), stick an emoji
 * or icon on the end, or just spell it a little differently round to round.
 * The folding and fuzzy-match primitives now live in `identity.ts` (the single
 * comparison scheme); this module keeps the roster-string–oriented API used by
 * the submission flow, snapping each submission to the closest roster name when
 * it's confident and leaving the original visible so the host can undo it.
 */

import type { ParsedThreadMessage, SubmissionEntry } from './types';
import { normalizeName, bestMatch, type MatchCandidate } from './identity';

export { normalizeName };

export interface RosterMatch {
  /** The roster's spelling — what the entry should be renamed to. */
  name: string;
  confidence: 'exact' | 'fuzzy';
}

/**
 * Closest roster name for a submitted name, or null when nothing is close
 * enough. "Exact" means equal after folding (homoglyphs/emoji/case); "fuzzy"
 * means a small edit distance. Ambiguous ties (two roster names equally close)
 * return null rather than guessing. Thin wrapper over `identity.bestMatch`,
 * using each roster name as its own candidate id.
 */
export function matchRosterName(submitted: string, roster: readonly string[]): RosterMatch | null {
  const target = normalizeName(submitted);
  if (!target) return null;
  const candidates: MatchCandidate[] = roster.map((name) => ({ id: name, norm: normalizeName(name) }));
  const match = bestMatch(target, candidates);
  return match ? { name: match.id, confidence: match.confidence } : null;
}

/** Canonicalize one entry's player against the roster, tracking the original. */
function canonicalizeEntry(entry: SubmissionEntry, roster: readonly string[]): SubmissionEntry {
  // The host has already vetted manually-touched entries — leave them alone.
  if (entry.corrected) return entry;

  // Always match from the *original* submission, so re-running after a roster
  // edit re-evaluates cleanly instead of matching our own previous rename.
  const source = entry.autoMatchedFrom ?? entry.player;
  const match = matchRosterName(source, roster);

  if (match && match.name !== source) {
    if (entry.player === match.name && entry.autoMatchedFrom === source) return entry;
    return { ...entry, player: match.name, autoMatchedFrom: source };
  }
  // No useful match now — make sure we're showing the original name.
  if (entry.autoMatchedFrom !== undefined || entry.player !== source) {
    const { autoMatchedFrom: _drop, ...rest } = entry;
    return { ...rest, player: source };
  }
  return entry;
}

/**
 * Snap every not-yet-reviewed submission to its closest roster name. Reviewed
 * messages are left untouched (the host already confirmed those names), and an
 * empty roster is a no-op. Pure — returns a new array only where something
 * changed.
 */
export function applyRosterToMessages(messages: ParsedThreadMessage[], roster: readonly string[]): ParsedThreadMessage[] {
  if (roster.length === 0) return messages;
  return messages.map((message) => {
    if (message.reviewed) return message;
    let changed = false;
    const entries = message.entries.map((entry) => {
      const next = canonicalizeEntry(entry, roster);
      if (next !== entry) changed = true;
      return next;
    });
    return changed ? { ...message, entries } : message;
  });
}
