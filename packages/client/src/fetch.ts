// The one way the client reaches the network: a fetch the site passes in (a test's recording
// fetch, the mock's fake Worker), or the platform's own. Always called as a plain function, never
// as a method of something else, so a browser's fetch works as it is.

/** The slice of fetch the client uses: a URL string and the usual init. */
export type ApiFetch = (input: string, init?: RequestInit) => Promise<Response>;

/**
 * The fetch the backends call: the one passed in, else the global one, looked up at the moment
 * of each call (so a fetch installed later is the one that runs). It gets exactly the arguments
 * the call gave: `fetch(url)` stays one argument.
 */
export function resolveFetch(fetch?: ApiFetch): ApiFetch {
  if (fetch) return (...args) => fetch(...args);
  return (...args) => globalThis.fetch(...args);
}
