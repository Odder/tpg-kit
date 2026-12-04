// The index's search: a plain, case-insensitive substring match over what an entry says about
// itself (its id and title, the exports it covers, its notes) and about its states (their ids and
// titles, and the golden cases they show). The packages' grouping stays; an empty query shows all.
import type { GalleryEntry } from '@tpg-kit/ui';
import type { PackageEntries } from './entries';

/** The texts a query is looked for in, lower case. */
export function searchTexts(entry: GalleryEntry): string[] {
  return [entry.id, entry.title, ...entry.covers, entry.notes ?? '', ...entry.states.flatMap((s) => [s.id, s.title, s.golden ?? ''])].map((t) =>
    t.toLowerCase(),
  );
}

export function matches(entry: GalleryEntry, query: string): boolean {
  const q = query.trim().toLowerCase();
  return q === '' || searchTexts(entry).some((t) => t.includes(q));
}

/** The groups with only the entries that match; a group left empty is dropped (unless the query is empty). */
export function search(groups: readonly PackageEntries[], query: string): PackageEntries[] {
  if (query.trim() === '') return [...groups];
  return groups.map((g) => ({ pkg: g.pkg, entries: g.entries.filter((e) => matches(e, query)) })).filter((g) => g.entries.length > 0);
}
