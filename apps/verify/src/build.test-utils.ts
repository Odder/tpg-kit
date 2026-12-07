// The file's build, run from a test as a site runs it: for production. vitest sets NODE_ENV to "test",
// and Vite, finding it set, leaves it and bundles Solid's development build (its checks, and the
// addresses in their messages): not the file a person downloads.
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build, type InlineConfig } from 'vite';

const APP = join(dirname(fileURLToPath(import.meta.url)), '..');

/** Builds verify.html with this app's vite.config.ts and `config` over it, NODE_ENV "production" while it runs. */
export async function buildVerifier(config: InlineConfig): Promise<void> {
  const nodeEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  try {
    await build({ configFile: join(APP, 'vite.config.ts'), logLevel: 'silent', ...config });
  } finally {
    process.env.NODE_ENV = nodeEnv;
  }
}
