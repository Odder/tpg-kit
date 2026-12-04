// The site's photo decoder (D41, D60): @tpg-kit/browser/photos' createDecodeClient over the site's
// decode Worker (SitePlatform.workers.photoDecode), whose entry carries the site's HEIC decoder. The
// platform install sets it up (platform.ts); a tool passes photoDecoder() to openPhoto as its
// `decode`. The client's module is loaded
// at the first decode (the tool that decodes has already loaded it, for openPhoto), so the platform
// install doesn't bring Pinpoint's photo code into the app's first chunk.

import type { DecodeClient, DecodeWorkerLike } from '@tpg-kit/browser/photos';

let installed: { spawn: (() => DecodeWorkerLike) | undefined } | null = null;

/** Set up the decoder over the site's decode Worker factory (the platform install, once). Nothing is made yet. */
export function installPhotoDecoder(spawn: (() => DecodeWorkerLike) | undefined): void {
  installed = { spawn };
}

/**
 * The site's decode, openPhoto's `decode` argument: a HEIC or TIFF photo re-encoded as a JPEG in a
 * Worker of its own, ended when its job ends (createDecodeClient's decodeInWorker). Undefined when
 * the site has no decode Worker: openPhoto then fails such a photo as a failed decode. Throws before
 * the platform install.
 */
export function photoDecoder(): DecodeClient['decodeInWorker'] | undefined {
  const at = installed;
  if (!at) throw new Error('@tpg-kit/shell: the platform is not installed yet (installSite).');
  const spawn = at.spawn;
  if (!spawn) return undefined;
  return async (kind, file) => {
    const { createDecodeClient } = await import('@tpg-kit/browser/photos');
    return createDecodeClient(spawn).decodeInWorker(kind, file);
  };
}
