// Which backend a build of the site talks to (D40, D69, D70), picked by the build's mode, as plain data:
// site.config.ts and main.tsx read it, and so does vite.config.ts, in Node, which refuses a build whose
// Worker's address isn't known yet.
//   - mock: the dev server, the tests and a plain `vite build`. The mock's made-up world, its servers
//     and its bot.
//   - preview (`vite build --mode preview`): the preview Worker, which reads the production bucket
//     read only (D69). No bot: the browser calls the bot itself, and the bot's actions post in Discord,
//     which the Worker's gate can't cover. A banner says nothing here is saved.
//   - production (`vite build --mode production-worker`): the Worker and the bot.

/** A build's backend. */
export type BackendMode = 'mock' | 'preview' | 'production';

/** The Vite mode of each Worker build. */
export const WORKER_MODES = { preview: 'preview', production: 'production-worker' } as const;

/** The backend a Vite mode builds for: a Worker's for its mode, else the mock. */
export function backendMode(viteMode: string): BackendMode {
  if (viteMode === WORKER_MODES.preview) return 'preview';
  if (viteMode === WORKER_MODES.production) return 'production';
  return 'mock';
}

/** The TPG bot on production. */
export const PRODUCTION_BOT_URL = 'https://tpgbot.odder.dev';

/** What the preview's banner says (main.tsx shows it): a write there answers 403 read_only. */
export const READ_ONLY_NOTICE =
  "This is a preview of the new site. It shows the real site's boards and CSVs, but it can't change anything: saving, publishing and uploading don't work here.";
