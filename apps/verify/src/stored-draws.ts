// A stored draw, for a file opened with `?c=<code>`: @tpg-kit/client's read (GET /fairdraw/:code),
// on the Worker of the site the file was built for: the site's build passes it in as
// __VERIFY_WORKER__ (vite.config.ts; Cellery's vite/offline-verifier.ts). A build for no Worker (a
// mock site's, or this app's own build) reads none, and the page says it couldn't load the draw.
import { createContractBackend } from '@tpg-kit/client';
import type { FairDrawContract } from '@tpg-kit/fairdraw';

/** What a file built for no Worker says when a link names a code. */
export const NO_WORKER = 'this file reads no stored draws (it was built without a Worker)';

/** The read on a Worker (or none): the draw stored under a code, or null when the Worker has none. */
export function contractReader(worker: string | null): (code: string) => Promise<FairDrawContract | null> {
  if (!worker) return async () => Promise.reject(new Error(NO_WORKER));
  const backend = createContractBackend(worker, (input, init) => globalThis.fetch(input, init));
  return (code) => backend.get(code);
}

/** The draw stored under `code` on the file's Worker, or null when the Worker has none. */
export const getContract = (code: string): Promise<FairDrawContract | null> => contractReader(__VERIFY_WORKER__)(code);
