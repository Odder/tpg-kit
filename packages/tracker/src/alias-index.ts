// Pure helpers for the redacted alias map (see stores/aliases.ts + the Worker's
// GET /aliases). The map is a list of { canonical_name (Discord username),
// aliases (in-game names) } — NO Discord ids. From it we build two indexes:
//   • alias name  -> Discord handle   (for host auto-handles; ambiguity-aware)
//   • Discord handle -> that player's aliases   (to find your own games)
// All lookups are case-insensitive and run entirely offline.

export interface RedactedAlias {
  /** Discord username. */
  canonical_name: string;
  /** In-game names this player appears as. */
  aliases: string[];
}

export interface AliasMapPayload {
  /** Content hash — lets the client cache-bust when the map changes. */
  version: string;
  players: RedactedAlias[];
}

export interface AliasIndex {
  /**
   * Lowercased in-game name -> Discord handle, or `null` when the name maps to
   * more than one handle (ambiguous — e.g. generic first names). Consumers must
   * treat `null` as "don't assume".
   */
  aliasToHandle: Map<string, string | null>;
  /** Lowercased Discord handle -> that player's in-game aliases. */
  handleToAliases: Map<string, string[]>;
  count: number;
}

const norm = (s: string): string => s.trim().toLowerCase();

export function buildAliasIndex(players: RedactedAlias[]): AliasIndex {
  const aliasToHandle = new Map<string, string | null>();
  const handleToAliases = new Map<string, string[]>();

  for (const p of players) {
    const handle = p.canonical_name?.trim() ?? '';
    if (handle) handleToAliases.set(norm(handle), p.aliases ?? []);
    for (const a of p.aliases ?? []) {
      const key = norm(a);
      if (!key) continue;
      if (!aliasToHandle.has(key)) {
        aliasToHandle.set(key, handle || null);
      } else {
        const cur = aliasToHandle.get(key);
        // Seen before under a different handle → ambiguous, poison to null.
        if (cur != null && norm(cur) !== norm(handle)) aliasToHandle.set(key, null);
      }
    }
  }

  return { aliasToHandle, handleToAliases, count: players.length };
}

/** Resolve an in-game name to a Discord handle — only when unambiguous. */
export function resolveHandle(index: AliasIndex, name: string): string | null {
  return index.aliasToHandle.get(norm(name)) ?? null; // unknown or ambiguous → null
}

/** The in-game aliases registered for a given Discord username. */
export function aliasesForHandle(index: AliasIndex, handle: string): string[] {
  return index.handleToAliases.get(norm(handle)) ?? [];
}
