// Romanization for player search + sort on the public board.
//
// Two problems this solves on the Players / Head-to-head pickers:
//   • You can't type a Cyrillic name like "Шоплер" on a Latin keyboard — so we
//     romanize names ("shopler") and match the query against that.
//   • Raw code-point sorting dumps every non-Latin name in a block after (or
//     before) the Latin ones — so "Шоплер" would never sit under "sh". Sorting by
//     the romanized key puts it exactly where a reader expects.
//
// This is a PHONETIC romanization (ш → "sh"), deliberately different from the
// visual homoglyph folding in host/identity.ts (ш → "w", "looks like"): here we
// want a Latin speaker's spelling, not a look-alike.

// Lowercase source letter → Latin. Precomposed keys so Cyrillic й/ё keep their
// value (NFD would strip their marks and lose the distinction).
const TRANSLIT: Record<string, string> = {
  // ── Russian ──
  а: 'a',
  б: 'b',
  в: 'v',
  г: 'g',
  д: 'd',
  е: 'e',
  ё: 'yo',
  ж: 'zh',
  з: 'z',
  и: 'i',
  й: 'y',
  к: 'k',
  л: 'l',
  м: 'm',
  н: 'n',
  о: 'o',
  п: 'p',
  р: 'r',
  с: 's',
  т: 't',
  у: 'u',
  ф: 'f',
  х: 'kh',
  ц: 'ts',
  ч: 'ch',
  ш: 'sh',
  щ: 'shch',
  ъ: '',
  ы: 'y',
  ь: '',
  э: 'e',
  ю: 'yu',
  я: 'ya',
  // ── Ukrainian / Belarusian ──
  і: 'i',
  ї: 'yi',
  є: 'ye',
  ґ: 'g',
  ў: 'w',
  // ── Serbian / Macedonian ──
  ј: 'j',
  љ: 'lj',
  њ: 'nj',
  џ: 'dz',
  ћ: 'c',
  ђ: 'dj',
  ѕ: 'dz',
  ќ: 'k',
  ѓ: 'g',
  // ── Greek (incl. common accented vowels) ──
  α: 'a',
  ά: 'a',
  β: 'v',
  γ: 'g',
  δ: 'd',
  ε: 'e',
  έ: 'e',
  ζ: 'z',
  η: 'i',
  ή: 'i',
  θ: 'th',
  ι: 'i',
  ί: 'i',
  ϊ: 'i',
  ΐ: 'i',
  κ: 'k',
  λ: 'l',
  μ: 'm',
  ν: 'n',
  ξ: 'x',
  ο: 'o',
  ό: 'o',
  π: 'p',
  ρ: 'r',
  σ: 's',
  ς: 's',
  τ: 't',
  υ: 'y',
  ύ: 'y',
  ϋ: 'y',
  ΰ: 'y',
  φ: 'f',
  χ: 'ch',
  ψ: 'ps',
  ω: 'o',
  ώ: 'o',
};

/** Lowercased Latin romanization of a name (accents folded). */
export function romanize(input: string): string {
  const lower = input.toLowerCase();
  let out = '';
  for (const ch of lower) out += TRANSLIT[ch] ?? ch;
  // Fold any remaining Latin accents (José → jose).
  return out.normalize('NFD').replace(/\p{M}/gu, '');
}

/** Match key: romanized, letters/numbers only (drops spaces/punctuation). */
export function searchKey(input: string): string {
  return romanize(input).replace(/[^\p{L}\p{N}]/gu, '');
}

/** Alphabetical comparison on the romanized form ("Шоплер" sorts under "sh"). */
export function compareNames(a: string, b: string): number {
  return romanize(a).localeCompare(romanize(b)) || a.localeCompare(b);
}

/** Does `name` match the typed `query` (either script, romanized or literal)? */
export function nameMatches(name: string, query: string): boolean {
  const raw = query.trim().toLowerCase();
  if (!raw) return true;
  if (name.toLowerCase().includes(raw)) return true;
  const qk = searchKey(raw);
  return qk.length > 0 && searchKey(name).includes(qk);
}
