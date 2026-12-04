// wrangler.toml as wrangler itself reads it (its unstable_readConfig: inheritance and all), so the
// tests run the Worker with the compatibility settings a deploy uses. Tests compare its values with
// each other; they never print them (the bucket's and the Worker's names, the routes: D70).

import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { unstable_readConfig } from 'wrangler';

export const WRANGLER_TOML = resolve(dirname(fileURLToPath(import.meta.url)), '../wrangler.toml');

export type WorkerEnvName = 'local' | 'preview' | 'production';

/** One environment's resolved config ('local': the top level). */
export function readWorkerConfig(env: WorkerEnvName) {
  return unstable_readConfig({ config: WRANGLER_TOML, ...(env === 'local' ? {} : { env }) }, { hideWarnings: true });
}
