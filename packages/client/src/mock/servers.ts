// The mock's Discord servers: a registry of its own, standing in for the site's, which the Worker
// bundles. The lookups behave as @tpg-kit/base's server registry's do (serverById, resolveServer,
// serverLabel). Guild ids here are never numbers, so a mock id can't be mistaken for a real one
// (D18, D24).

export interface MockServer {
  /** The guild id (non-numeric in the mock). */
  id: string;
  /** The short label a board or a context stores. */
  label: string;
  /** The server's full name. */
  name: string;
  /** Lower-cased free-text labels that also resolve to it. */
  aliases: string[];
}

/** The mock's three servers. Nobody in the cast is in SERVER-C. */
export const MOCK_SERVERS: readonly MockServer[] = [
  { id: 'guild-a', label: 'SERVER-A', name: 'Server A', aliases: ['server-a-cord'] },
  { id: 'guild-b', label: 'SERVER-B', name: 'Server B', aliases: [] },
  { id: 'guild-c', label: 'SERVER-C', name: 'Server C', aliases: [] },
];

/** A server by its guild id. */
export function serverById(servers: readonly MockServer[], id: string | null | undefined): MockServer | undefined {
  if (!id) return undefined;
  return servers.find((s) => s.id === id);
}

/** A server by a label, an alias or a guild id (case-insensitive for labels). */
export function resolveServer(servers: readonly MockServer[], labelOrId: string | null | undefined): MockServer | undefined {
  const v = labelOrId?.trim();
  if (!v) return undefined;
  const byId = serverById(servers, v);
  if (byId) return byId;
  const key = v.toLowerCase();
  return servers.find((s) => s.label.toLowerCase() === key || s.aliases.includes(key));
}

/** A stored server value as its label: the registry's, else the value trimmed. Blank in, undefined out. */
export function serverLabelIn(servers: readonly MockServer[], labelOrId: string | null | undefined): string | undefined {
  const known = resolveServer(servers, labelOrId);
  if (known) return known.label;
  return labelOrId?.trim() || undefined;
}

/** The mock registry's labels, as a client's `serverLabel` option. */
export const mockServerLabel = (labelOrId: string | null | undefined): string | undefined => serverLabelIn(MOCK_SERVERS, labelOrId);
