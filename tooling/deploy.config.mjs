// Where each deploy goes (T-097): the one place tooling/scripts/deploy.mjs reads its targets from. None
// of it is secret: the Pages projects, the sites' addresses, and the Workers' names and custom domains.
// A Worker's workers.dev address never goes here, nor anywhere in the repo: it names the owner's account.
//
// apps/worker/test/deploy.test.ts holds this file to wrangler.toml (the Workers' names; the preview
// site's origin is the preview Worker's ALLOWED_ORIGINS, production's is first in production's) and to
// apps/cellery/src/site.meta.ts (the site's origin, the Workers' addresses), compared, never shown.

/**
 * @typedef {object} DeployTarget
 * @property {{ project: string, origin: string, build: string }} site the Pages project, the address it
 *   serves, and Cellery's build script for it (apps/cellery/package.json)
 * @property {{ name: string, origin: string }} worker the Worker (wrangler.toml's environment of the same
 *   name as this target) and its custom domain
 * @property {boolean} readOnly the Worker answers every write 403 `read_only` (D69): a smoke check asks
 */

/** @type {Readonly<Record<'preview' | 'production', DeployTarget>>} */
export const DEPLOY_TARGETS = Object.freeze({
  preview: {
    site: { project: 'tpg-kit-preview', origin: 'https://tpg-kit-preview.pages.dev', build: 'build:preview' },
    worker: { name: 'tpg-csv-preview', origin: 'https://tpg-csv-preview.odder.dev' },
    readOnly: true,
  },
  production: {
    site: { project: 'tpg-kit', origin: 'https://tpg.odder.dev', build: 'build:worker' },
    worker: { name: 'tpg-csv', origin: 'https://tpg-csv.odder.dev' },
    readOnly: false,
  },
});

/** The Pages branch every deploy goes to: each project's production branch. */
export const PAGES_BRANCH = 'main';

/** The site's pages the smoke checks ask for: the home page, a route (the SPA's fallback serves it) and the service worker. */
export const SITE_CHECKS = ['/', '/analysis/proximity', '/sw.js'];

/** The Worker's read the smoke checks ask for: the community CSVs' list, public. */
export const WORKER_CHECK = '/csvs';
