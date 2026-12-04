// What a paste into the roster's smart input is, in DatasetsPlayers' order: a Discord
// thread (usernames, coordinates and image attachments), else a list of names (one per line),
// else a one-line search query. The component matches the names and builds its rows.

import { deduplicateSubmissions, extractSubmissions, type ParsedSubmission } from './discord-parser';

/** A roster paste, by what it holds. */
export type RosterPaste =
  /** Nothing but white space. */
  | { kind: 'empty' }
  /** A Discord thread: one submission per user, the last one each. */
  | { kind: 'thread'; submissions: ParsedSubmission[] }
  /** Two or more lines that aren't blank, trimmed: a name each. */
  | { kind: 'names'; lines: string[] }
  /** One line: a search across the dataset sources, trimmed. */
  | { kind: 'query'; query: string }
  /** More than one line with only one that isn't blank, and no thread. */
  | { kind: 'other' };

// Discord thread? (usernames + coordinates + image attachments)
function threadSubmissions(text: string): ParsedSubmission[] {
  if (!text.trim() || !text.includes('\n')) return [];
  try {
    return deduplicateSubmissions(extractSubmissions(text));
  } catch {
    return [];
  }
}

// Multi-line name list? (one username per line)
function nameLines(text: string, thread: ParsedSubmission[]): string[] {
  if (thread.length > 0) return [];
  const lines = text
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  return lines.length >= 2 ? lines : [];
}

// Single-line query → live search across all dataset sources.
const isSearchQuery = (text: string) => !!text.trim() && !text.includes('\n');

/**
 * Which kind of paste `text` is. Only text with a line break and something besides white space
 * is read as a thread, and a thread parser that throws counts as no thread.
 */
export function classifyRosterPaste(text: string): RosterPaste {
  const thread = threadSubmissions(text);
  if (thread.length > 0) return { kind: 'thread', submissions: thread };
  const lines = nameLines(text, thread);
  if (lines.length > 0) return { kind: 'names', lines };
  if (isSearchQuery(text)) return { kind: 'query', query: text.trim() };
  if (!text.trim()) return { kind: 'empty' };
  return { kind: 'other' };
}
