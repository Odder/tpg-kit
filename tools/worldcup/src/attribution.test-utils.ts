// What the two attribution tests share (tournament.attribution.test.tsx, worldcup.attribution.test.tsx):
// what Solid said on the console while a case played, a case with one step looked at from both sides,
// and whether the rows a list showed before a step are the rows it shows after.
import { afterEach, beforeEach, vi } from 'vitest';
import type { Case } from '../../../tooling/vitest/equiv.test-utils';

/**
 * Listens to console.warn and console.error for each test of the file, and answers with Solid's
 * diagnostics among what was said since the test began: an entry that starts with a code in capitals,
 * in brackets. The first entry of a code carries, on lines of its own, where to read about it, so an
 * entry is judged by its first line; said alone, those lines are no diagnostic.
 */
export function solidDiagnostics(): () => string[] {
  let said: string[] = [];
  beforeEach(() => {
    said = [];
    for (const level of ['warn', 'error'] as const)
      vi.spyOn(console, level).mockImplementation((...args: unknown[]) => void said.push(args.map(String).join(' ')));
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });
  const isDiagnostic = (line: string) => /\[[A-Z][A-Z_]{7,}\]/.test(line) && !/^\[[A-Z_]+\] (what it means|agent repair guide|deeper evidence)/.test(line);
  /** Where Solid says an entry is: its "at" line, without the test server's address. */
  const where = (entry: string) => /\n\s+at (?:https?:\/\/[^/]+\/)?(\S+)/.exec(entry)?.[1] ?? 'nowhere it names';
  return () => said.filter((entry) => isDiagnostic(entry.split('\n')[0])).map((entry) => `${entry.split('\n')[0].slice(0, 110)}… at ${where(entry)}`);
}

/** A case with one of its steps wrapped: `look` runs the step and looks before and after it. */
export function around(c: Case, name: string, look: (act: () => Promise<void>) => Promise<void>): Case {
  if (!c.steps?.some((s) => s.name === name)) throw new Error(`"${c.id}" has no step "${name}"`);
  return { ...c, steps: c.steps.map((s) => (s.name === name ? { name, act: (log) => look(async () => void (await s.act(log))) } : s)) };
}

/** A row's place on the page: the element that holds its list, and what the row is of (its words, for a player's name). */
export interface Kept {
  /** The rows found after the step whose list and words were there before it. */
  again: number;
  /** Of those, the rows that are not the element they were: built again for the same record. */
  rebuilt: string[];
}

/**
 * Compares two looks at the same rows (`elements` finds them, `of` says which record a row is of):
 * a row found after, in the same list and of the same record as one found before, should be that element.
 */
export function kept(before: Element[], after: Element[], of: (row: Element) => string): Kept {
  const was = new Map<Element | null, Map<string, Element>>();
  for (const row of before) {
    const list = was.get(row.parentElement) ?? new Map<string, Element>();
    list.set(of(row), row);
    was.set(row.parentElement, list);
  }
  let again = 0;
  const rebuilt: string[] = [];
  for (const row of after) {
    const earlier = was.get(row.parentElement)?.get(of(row));
    if (!earlier) continue;
    again++;
    if (earlier !== row) rebuilt.push(of(row));
  }
  return { again, rebuilt };
}

/** Every row on the page that names a player: a <tr>, a match's button, or a list's line (the names are the pages' `.wc-link`s). */
export const playerRows = (): Element[] => [
  ...new Set([...document.querySelectorAll('.wc-link')].map((name) => name.closest('tr, button') ?? name.parentElement?.parentElement ?? name)),
];
/** Which record a row is of: the players it names. */
export const playersOf = (row: Element): string => [...row.querySelectorAll('.wc-link')].map((name) => name.textContent).join(' v ');
