// The site's one tracker importer (@tpg-kit/browser/players' createTrackerImporter, over the site's
// parse Worker), which the platform install sets up (platform.ts, which re-exports trackerImporter)
// and the tracker store uses (./tracker-lib's runImport). It is made on first use: its module (the
// import, the parse pool, the index build) loads then, as its own chunk. Kept apart from platform.ts
// so the stores don't import the platform's packages.

import type { TrackerImporter } from '@tpg-kit/browser/players';
import type { TrackerParseWorker } from '@tpg-kit/tracker';

let installed: { spawn: (() => TrackerParseWorker) | undefined; importer: Promise<TrackerImporter> | null } | null = null;

/** Set up the importer over the site's parse Worker factory (the platform install, once). Nothing is made yet. */
export function installTrackerImporter(spawn: (() => TrackerParseWorker) | undefined): void {
  installed = { spawn, importer: null };
}

/**
 * The one tracker importer (the tracker store's), over the site's parse Worker. Made on first use; if
 * its module can't be loaded, the next call tries again. Throws before the platform install.
 */
export function trackerImporter(): Promise<TrackerImporter> {
  const at = installed;
  if (!at) throw new Error('@tpg-kit/shell: the platform is not installed yet (installSite).');
  if (!at.importer) {
    const made = import('@tpg-kit/browser/players').then(({ createTrackerImporter }) => createTrackerImporter(at.spawn));
    at.importer = made;
    made.catch(() => {
      if (at.importer === made) at.importer = null;
    });
  }
  return at.importer;
}
