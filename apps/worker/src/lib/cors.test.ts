import { beforeAll, describe, expect, it } from 'vitest';
import { readWorkerConfig } from '../../test/config.test-utils';
import { corsHeaders, isAllowedAppOrigin, useAllowedOrigins } from './cors';

// The allow-list is both the CORS rule and the short-link open-redirect guard,
// so it must take the app's own origins (prod + any local dev URL) and nothing
// that merely looks like them.

// The app's own origins are a var now (D71): production's, as wrangler.toml gives it.
beforeAll(() => {
  useAllowedOrigins({ ALLOWED_ORIGINS: readWorkerConfig('production').vars.ALLOWED_ORIGINS as string });
});

describe('isAllowedAppOrigin', () => {
  it.each([
    'https://tpg.odder.dev',
    'http://localhost',
    'http://localhost:3000',
    'http://localhost:5199',
    'http://127.0.0.1:3000',
    'http://tpg-tools.localhost',
    'http://tpg-tools.localhost:8080',
    'http://a.b.localhost',
  ])('allows %s', (origin) => {
    expect(isAllowedAppOrigin(origin)).toBe(true);
  });

  it.each([
    'https://evil.com',
    'https://localhost.evil.com',
    'http://evil-localhost',
    'http://evillocalhost',
    'http://localhost.',
    'http://tpg-tools.localhost.evil.com',
    'http://127.0.0.1.evil.com',
    'https://tpg.odder.dev.evil.com',
    'http://.localhost',
    'http://localhost:3000/path',
  ])('rejects %s', (origin) => {
    expect(isAllowedAppOrigin(origin)).toBe(false);
  });
});

describe('corsHeaders', () => {
  const req = (origin: string) => new Request('https://worker.test/x', { headers: { Origin: origin } });

  it('echoes a dev proxy origin', () => {
    expect(corsHeaders(req('http://tpg-tools.localhost'))['Access-Control-Allow-Origin']).toBe('http://tpg-tools.localhost');
  });

  it('sends no Allow-Origin for anyone else', () => {
    expect(corsHeaders(req('https://evil.com'))['Access-Control-Allow-Origin']).toBeUndefined();
  });
});
