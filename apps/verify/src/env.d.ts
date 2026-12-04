/// <reference types="vite/client" />

/**
 * The Worker a file opened with `?c=<code>` reads its draw from (stored-draws.ts), or null: a build
 * constant (vite.config.ts's `define`), which the site's build sets to its own Worker.
 */
declare const __VERIFY_WORKER__: string | null;
