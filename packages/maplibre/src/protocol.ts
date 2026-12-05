// What the clients use of MapLibre and of a Worker, and the claim on a protocol (D43).

/** A custom protocol's loader, the way maplibre-gl's addProtocol takes one. */
export type ProtocolLoad = (params: { url: string }, abort: AbortController) => Promise<{ data: unknown }>;

/**
 * What a client uses of a MapLibre library: its protocol registry. maplibre-gl (6.x) is one as it
 * is (`import * as maplibregl from 'maplibre-gl'`). The registry belongs to that copy of the library,
 * so a page with two copies passes the one its maps come from.
 */
export interface ProtocolHost {
  addProtocol(name: string, load: ProtocolLoad): void;
  removeProtocol(name: string): void;
}

/** What a client uses of a Worker. A DOM Worker is one. */
export interface WorkerLike {
  postMessage(message: unknown, transfer?: Transferable[]): void;
  onmessage: ((e: MessageEvent) => void) | null;
  onerror: ((e: ErrorEvent) => void) | null;
  terminate(): void;
}

/** The protocols each host has given a client: one client per protocol and host. */
const claims = new WeakMap<ProtocolHost, Set<string>>();

/**
 * Claims `protocol` on `host` for one client. MapLibre keeps one loader per protocol name and
 * silently replaces it, so a second client would take the first one's tiles over without a word:
 * it throws instead. The function returned frees the claim (the client's dispose()).
 */
export function claimProtocol(host: ProtocolHost, protocol: string): () => void {
  let names = claims.get(host);
  if (!names) claims.set(host, (names = new Set()));
  if (names.has(protocol)) {
    throw new Error(`${protocol}:// is already claimed on this MapLibre by another client; dispose() that one first`);
  }
  names.add(protocol);
  const held = names;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    held.delete(protocol);
  };
}
