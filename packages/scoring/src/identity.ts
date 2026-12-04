/**
 * Player identity for the Host tool — the ONE place names become identity.
 *
 * The host tool historically reconstructed identity at every layer by
 * lowercasing a display string (four different, non-shared schemes: roster
 * fuzzy-match, the Discord-handle `nameKey`, scoring's `.toLowerCase()`, and
 * `competitorKey`). A player who changed their Discord nickname mid-season
 * silently became a *new* competitor. This module is the single source of
 * truth that replaces all of that:
 *
 *  - `normalizeName`  — the one comparison folding (homoglyphs, diacritics,
 *                       emoji, case).
 *  - `resolvePlayer`  — map an observed name (from a Discord paste OR a bot)
 *                       to a stable player, given the kind of name it is.
 *  - `competitorKey`  — cross-round competitor identity keyed on stable player
 *                       ids, never on the mutable display string.
 *
 * Identity is anchored on a player's **username** (immutable) when known;
 * their **nickname** (mutable) and past **aliases** only feed fuzzy matching.
 * A player we've only ever seen by nickname (the Discord-paste reality) still
 * has a stable `id`, so attaching a username later re-keys nothing.
 *
 * Pure and dependency-free so the scoring/rounds engines can consume it without
 * importing the store; the store injects the live registry.
 */

// ─── Cross-script transliteration ────────────────────────────
// Keyed by the *lowercase* form (we lowercase before folding). This is a
// PHONETIC romanization — a Cyrillic/Greek letter maps to how it's actually
// spelled out in Latin (ш → "sh", г → "g"), NOT to whatever Latin letter it
// happens to resemble on screen.
//
// Why phonetic and not visual look-alikes: real players write the SAME name in
// either script — "Шема" and "Shema", "Гуро" and "Guro". Those only unify
// under transliteration. The old visual scheme folded ш→w (so "Шема"→"wema"),
// which never matched the Latin spelling AND wrongly collided a real "Шема"
// with an unrelated "Wema". A name styled in look-alike glyphs (Cyrillic "Рора"
// meant to read as "Popa") is self-consistent within its own submissions, so it
// doesn't need visual folding to match itself.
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
  ԛ: 'q',
  ԝ: 'w',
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
  φ: 'f',
  χ: 'ch',
  ψ: 'ps',
  ω: 'o',
  ώ: 'o',
};

/**
 * Comparison key for a name: compatibility-decompose (folds superscripts,
 * full-width, etc.), lowercase, transliterate Cyrillic/Greek to Latin, strip
 * diacritics, and drop everything that isn't a plain a–z/0–9 character (emoji,
 * spaces, icons, punctuation). A name with no Latin-ish content folds to "" and
 * never matches.
 */
export function normalizeName(input: string): string {
  const lowered = input.normalize('NFKD').toLowerCase();
  let folded = '';
  for (const ch of lowered) folded += TRANSLIT[ch] ?? ch;
  return folded
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/[^a-z0-9]/g, '');
}

// ─── Fuzzy matching ──────────────────────────────────────────

/**
 * How many edits we'll tolerate for a fuzzy match at a given key length. Short
 * names are exact-only — a one-letter edit on a 4-char name is as likely to be
 * a different person ("Vask" vs "Vosk") as a typo, and homoglyph/emoji cases
 * already fold to an exact match anyway.
 */
export function maxEditDistance(len: number): number {
  if (len <= 4) return 0;
  if (len <= 7) return 1;
  if (len <= 11) return 2;
  return 3;
}

/** Bounded Levenshtein: bails out early once the distance exceeds `max`. */
export function levenshtein(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  const prev = new Array<number>(b.length + 1);
  const cur = new Array<number>(b.length + 1);
  for (let j = 0; j <= b.length; j++) prev[j] = j;
  for (let i = 1; i <= a.length; i++) {
    cur[0] = i;
    let rowMin = i;
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (cur[j] < rowMin) rowMin = cur[j];
    }
    if (rowMin > max) return max + 1;
    for (let j = 0; j <= b.length; j++) prev[j] = cur[j];
  }
  return prev[b.length];
}

/** A candidate for fuzzy matching: an opaque id plus its pre-normalized key. */
export interface MatchCandidate {
  id: string;
  norm: string;
}

export type MatchConfidence = 'exact' | 'fuzzy';

export interface BestMatch {
  id: string;
  confidence: MatchConfidence;
}

/**
 * Closest candidate for a normalized target, or null when nothing is close
 * enough. "Exact" means equal after folding; "fuzzy" means a small edit
 * distance. Ambiguous ties (two candidates equally close) return null rather
 * than guessing. A candidate may appear under several normalized keys (its
 * nickname + aliases) — the caller expands those into separate entries.
 */
export function bestMatch(target: string, candidates: readonly MatchCandidate[]): BestMatch | null {
  if (!target) return null;

  let best: { id: string; dist: number } | null = null;
  let secondDist = Infinity;

  for (const cand of candidates) {
    if (!cand.norm) continue;
    if (cand.norm === target) return { id: cand.id, confidence: 'exact' };

    const allowed = maxEditDistance(Math.max(cand.norm.length, target.length));
    if (allowed === 0) continue;
    const dist = levenshtein(target, cand.norm, allowed);
    if (dist > allowed) continue;

    // A different key on a candidate we've already picked shouldn't count as an
    // ambiguous rival against itself.
    if (best && cand.id === best.id) {
      if (dist < best.dist) best = { id: cand.id, dist };
      continue;
    }
    if (!best || dist < best.dist) {
      secondDist = best ? best.dist : secondDist;
      best = { id: cand.id, dist };
    } else if (dist < secondDist) {
      secondDist = dist;
    }
  }

  if (best && best.dist < secondDist) return { id: best.id, confidence: 'fuzzy' };
  return null;
}

/**
 * Relaxed "did you mean?" — the closest existing players to an observed name,
 * ranked, for when it did NOT confidently auto-match and we want to offer them
 * as a one-click correction ("Did you mean gribble0 instead of Gribble?"). More
 * lenient than {@link bestMatch}: it allows substring overlap and a larger edit
 * distance, returns several, and NEVER auto-applies — the host chooses.
 * Returns candidate ids, closest first, excluding `excludeId`.
 */
export function suggestMatches(name: string, players: readonly IdentityLike[], excludeId?: string, limit = 3): string[] {
  const target = normalizeName(name);
  if (target.length < 3) return [];
  const scored: { id: string; score: number }[] = [];
  for (const p of players) {
    if (p.id === excludeId) continue;
    let best = Infinity;
    for (const raw of [p.nickname, p.username, ...(p.aliases ?? [])]) {
      const form = normalizeName(raw ?? '');
      if (form.length < 3) continue;
      if (form === target) {
        best = 0;
        break;
      }
      // One name contains the other (trailing tags, "gribble" ⊂ "gribble0").
      if (form.includes(target) || target.includes(form)) {
        best = Math.min(best, 0.5 + Math.abs(form.length - target.length) * 0.1);
        continue;
      }
      // A handful of edits — looser than the auto-match threshold (half the
      // longer name's length, so "KVLN47" still offers "KV46").
      const cap = Math.min(4, Math.max(2, Math.floor(Math.max(form.length, target.length) * 0.5)));
      const d = levenshtein(target, form, cap);
      if (d <= cap) best = Math.min(best, d);
    }
    if (best !== Infinity) scored.push({ id: p.id, score: best });
  }
  scored.sort((a, b) => a.score - b.score);
  return scored.slice(0, limit).map((s) => s.id);
}

// ─── Player resolution ───────────────────────────────────────

/**
 * The identity fields resolution needs. Structural, so this module never
 * depends on the store's types.
 */
export interface IdentityLike {
  /** Stable internal key — what teams/submissions reference. Never changes. */
  id: string;
  /** The player's Discord handle — the immutable identity anchor when known. */
  username?: string;
  /** Current display name (mutable). */
  nickname?: string;
  /** Past nicknames / spellings seen — feeds fuzzy matching, grows on confirm. */
  aliases?: string[];
}

/** What kind of name an ingestion source is handing us. */
export type NameKind = 'username' | 'nickname';

/** Resolve a stable player id to a display name (from the registry). */
export type NameOf = (id: string) => string;

export interface ResolveResult {
  /** The matched player's id, or null when nothing resolved (caller may mint). */
  id: string | null;
  /**
   * - `username`: exact match on an immutable username (a bot's happy path).
   * - `exact`:    folded-equal to a nickname/alias.
   * - `fuzzy`:    a small edit away from a nickname/alias — worth confirming.
   * - `none`:     no confident match.
   */
  confidence: 'username' | 'exact' | 'fuzzy' | 'none';
}

const rawKey = (s: string) => s.trim().replace(/^@/, '').toLowerCase();

/**
 * Resolve an observed name to a stable player. ONE pipeline for both name
 * kinds — `kind` decides what field a *minted* player gets (see the store's
 * resolveOrCreate), not which players are searchable:
 *
 *  1. Exact username match (immutable handle — a bot's happy path). Usernames
 *     are never fuzzy-matched: a wrong guess on a stable handle is worse than
 *     an unmatched one.
 *  2. Exact nickname/alias match after folding (homoglyphs, emoji, case).
 *  3. Fuzzy nickname/alias match (small typos) — flagged for review.
 *
 * Handle-mode used to stop after step 1, which minted a duplicate whenever an
 * old, nickname-only registry row ("Larkspur") got a handle-mode submission by the
 * same name. Names are identity; falling through to the name pipeline is
 * always saner than creating a second player the host must merge.
 *
 * Returns `{ id: null, confidence: 'none' }` when nothing is confident enough;
 * the caller decides whether to mint a provisional player (auto-roster) or ask.
 */
export function resolvePlayer(name: string, kind: NameKind, players: readonly IdentityLike[]): ResolveResult {
  void kind; // matching is kind-independent by design (see doc above)
  const raw = rawKey(name);
  if (!raw) return { id: null, confidence: 'none' };

  for (const p of players) {
    if (p.username && rawKey(p.username) === raw) return { id: p.id, confidence: 'username' };
  }

  const target = normalizeName(name);
  if (!target) return { id: null, confidence: 'none' };

  const candidates: MatchCandidate[] = [];
  for (const p of players) {
    if (p.nickname) candidates.push({ id: p.id, norm: normalizeName(p.nickname) });
    for (const a of p.aliases ?? []) candidates.push({ id: p.id, norm: normalizeName(a) });
  }
  const match = bestMatch(target, candidates);
  if (match) return { id: match.id, confidence: match.confidence };
  return { id: null, confidence: 'none' };
}

/**
 * Who a Discord account is in the registry, for a post from the TPG bot. Unlike a
 * pasted name this comes with real identity, so it's matched strictly: the account
 * id, then its exact username, then an exact display name for players who only
 * ever came from pasted threads. Never a near match, which could hand a post to the
 * wrong person, and never someone already tied to another account. Two people with
 * the same name is nobody's guess, so that's no match either.
 */
export function resolveDiscordPerson(
  person: { discordUserId: string; username: string; displayName: string },
  players: readonly (IdentityLike & { discordUserId?: string })[],
): { id: string | null; match: 'username' | 'exact' | 'none'; link: boolean } {
  for (const p of players) {
    if (p.discordUserId === person.discordUserId) return { id: p.id, match: 'username', link: false };
  }
  const free = players.filter((p) => !p.discordUserId);
  const raw = rawKey(person.username);
  for (const p of free) {
    if (p.username && rawKey(p.username) === raw) return { id: p.id, match: 'username', link: true };
  }
  const target = normalizeName(person.displayName);
  if (target) {
    const named = free.filter((p) => [p.nickname, ...(p.aliases ?? [])].some((name) => name && normalizeName(name) === target));
    if (named.length === 1) return { id: named[0].id, match: 'exact', link: true };
  }
  return { id: null, match: 'none', link: false };
}

// ─── Competitor identity ─────────────────────────────────────

/**
 * Stable identity key for a competitor (a solo player or a team), built from
 * player **ids** — never from the display string. Order-independent so a team's
 * key is stable regardless of how its members are listed, and unchanged when a
 * member's nickname changes. This is what cumulative standings and gauntlet
 * elimination match competitors across rounds by.
 */
export function competitorKey(playerIds: readonly string[]): string {
  return [...playerIds]
    .map((id) => id.trim())
    .filter(Boolean)
    .sort()
    .join('|');
}

/** The display label to show for a player id (nickname → username → the id). */
export function displayName(player: IdentityLike | undefined, fallback = ''): string {
  if (!player) return fallback;
  return player.nickname?.trim() || player.username?.trim() || fallback || player.id;
}
