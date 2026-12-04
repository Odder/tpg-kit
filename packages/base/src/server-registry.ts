// Canonical registry of known TPG Discord servers.
//
// Everything else in the app refers to a "server" by a free-text label — a host
// context's `discordServer` ("AB"), a community board's `server` ("ABCORD"), a
// tracker row's "Discord server" column. To tell which servers a signed-in user
// actually belongs to (from their Discord guild list) we need to resolve those
// labels to real guild ids. This is that map. Add a server here to make it
// recognisable across Games / Tracker / Community scoping.
//
// The labels below are the ones the community trackers sheet already uses, so
// tracker rows, host contexts and published boards all line up without any
// migration.
//
// The list itself is the site's (its `servers`, D47): `createServerRegistry(servers)`
// binds the lookups below to the list it is given, and the Worker builds the same registry
// from the same list. So "here" and "below" are that list.

/** A Discord guild, trimmed to what we store/show (from /users/@me/guilds). */
export interface DiscordGuild {
  id: string;
  name: string;
  /** Icon hash — build a CDN URL from it when needed; null when unset. */
  icon: string | null;
}

/** A known TPG server: its guild id plus the labels used to refer to it. */
export interface TpgServer {
  /** Discord guild id — the stable identity. */
  id: string;
  /** Short display label. This is what we store in host contexts and boards. */
  label: string;
  /** Full Discord server name, when known — shown as a subtitle when picking. */
  name?: string;
  /** Lower-cased free-text labels that also resolve to this server. */
  aliases: string[];
}

/**
 * The registry's four lookups, bound to `servers`, and the list itself. There is no built-in
 * list: the lookups know only the servers they are given.
 */
export function createServerRegistry(servers: readonly TpgServer[]) {
  /** A known TPG server by its guild id. */
  function serverById(id: string | null | undefined): TpgServer | undefined {
    if (!id) return undefined;
    return servers.find((s) => s.id === id);
  }

  /**
   * Resolve a free-text label OR a raw guild id to a known TPG server. Lets the
   * label namespace ("AB", "ABCORD") and the guild-id namespace (from the games
   * API / a user's guild list) meet. Returns undefined for anything unrecognised.
   */
  function resolveServer(labelOrId: string | null | undefined): TpgServer | undefined {
    const v = labelOrId?.trim();
    if (!v) return undefined;
    const byId = serverById(v);
    if (byId) return byId;
    const key = v.toLowerCase();
    return servers.find((s) => s.label.toLowerCase() === key || s.aliases.includes(key));
  }

  /**
   * The canonical display label for any stored server value — a guild id, a known
   * alias, or free text from before this registry existed. Unrecognised values are
   * passed through trimmed so nothing is ever lost or silently renamed; blank in,
   * undefined out.
   */
  function serverLabel(labelOrId: string | null | undefined): string | undefined {
    const known = resolveServer(labelOrId);
    if (known) return known.label;
    return labelOrId?.trim() || undefined;
  }

  /** How a server reads when you're picking one: "AB — Example Server". */
  function serverOptionText(server: TpgServer): string {
    return server.name ? `${server.label} — ${server.name}` : server.label;
  }

  return { servers, serverById, resolveServer, serverLabel, serverOptionText };
}
