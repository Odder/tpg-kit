/**
 * The slice of `fetch` the importers use, so the app hands its own in (core packages never read
 * globals). `globalThis.fetch` fits it as it is, and so does a test double.
 */
export interface AbortSignalLike {
  readonly aborted: boolean;
}

export interface FetchInitLike {
  signal?: AbortSignalLike | null;
  credentials?: string;
  cache?: string;
}

export interface FetchResponseLike {
  readonly ok: boolean;
  readonly status: number;
  readonly headers: { get(name: string): string | null };
  text(): Promise<string>;
  json(): Promise<unknown>;
}

// Declared as a method and taken out by name, so its parameters compare bivariantly: the
// platform's fetch wants a full AbortSignal in its RequestInit, and still fits.
interface FetchMethod {
  fetch(url: string, init?: FetchInitLike): Promise<FetchResponseLike>;
}
export type FetchLike = FetchMethod['fetch'];
