// ALLOWED_ORIGINS (D71): the CORS and open-redirect allow-list is a var, which index.ts hands to
// lib/cors.ts before routing; any localhost origin is allowed besides.
import { readFileSync } from 'node:fs';
import { URL } from 'node:url';
import { describe, expect, it } from 'vitest';
import worker from '../src/index';
import { corsHeaders, isAllowedAppOrigin, parseOrigins, useAllowedOrigins } from '../src/lib/cors';
import type { Env } from '../src/types';
import { readWorkerConfig } from './config.test-utils';

const SITE = 'https://site.example.invalid';
/** Cellery's origin, as its site.meta.ts says (read as text: an app imports no other app but for the server list, D72). */
const CELLERY_ORIGIN = /\n {2}origin: '([^']+)',\n/.exec(readFileSync(new URL('../../cellery/src/site.meta.ts', import.meta.url), 'utf8'))?.[1];
const OTHER = 'https://other.example.invalid';
const ask = (origin: string | null) => new Request('https://api.example.invalid/no-such-route', origin ? { headers: { Origin: origin } } : {});
const env = (ALLOWED_ORIGINS?: string) => ({ CSV_BUCKET: {} as R2Bucket, ...(ALLOWED_ORIGINS === undefined ? {} : { ALLOWED_ORIGINS }) }) as Env;

describe('parseOrigins', () => {
  it('reads a comma-separated list as the origins a browser sends', () => {
    expect([...parseOrigins(` ${SITE} ,${OTHER}/, https://third.example.invalid/some/path,,`)]).toEqual([SITE, OTHER, 'https://third.example.invalid']);
  });

  it("leaves out what isn't an origin, so a typo allows nothing", () => {
    expect([...parseOrigins('site.example.invalid, *, null, file:///x, ')]).toEqual([]);
    expect([...parseOrigins(undefined)]).toEqual([]);
  });
});

describe('the allow-list', () => {
  it('allows the listed origins and localhost, and nothing else', () => {
    useAllowedOrigins({ ALLOWED_ORIGINS: `${SITE}, ${OTHER}` });
    expect(corsHeaders(ask(SITE))['Access-Control-Allow-Origin']).toBe(SITE);
    expect(corsHeaders(ask(OTHER))['Access-Control-Allow-Origin']).toBe(OTHER);
    expect(corsHeaders(ask('http://tpg-kit.localhost:4114'))['Access-Control-Allow-Origin']).toBe('http://tpg-kit.localhost:4114');
    expect(corsHeaders(ask('https://elsewhere.example.invalid'))['Access-Control-Allow-Origin']).toBeUndefined();
    expect(corsHeaders(ask(null))).toEqual({ Vary: 'Origin', 'Cross-Origin-Resource-Policy': 'cross-origin' });
    expect([isAllowedAppOrigin(SITE), isAllowedAppOrigin('http://127.0.0.1:8787'), isAllowedAppOrigin('https://elsewhere.example.invalid')]).toEqual([
      true,
      true,
      false,
    ]);
  });

  it('follows the var: a new list replaces the old, and none leaves localhost alone', () => {
    useAllowedOrigins({ ALLOWED_ORIGINS: SITE });
    expect(isAllowedAppOrigin(SITE)).toBe(true);
    useAllowedOrigins({ ALLOWED_ORIGINS: OTHER });
    expect([isAllowedAppOrigin(SITE), isAllowedAppOrigin(OTHER)]).toEqual([false, true]);
    useAllowedOrigins({});
    expect([isAllowedAppOrigin(OTHER), isAllowedAppOrigin('http://localhost:4114')]).toEqual([false, true]);
  });

  it('is what the Worker answers with: index.ts takes it from the env on every request', async () => {
    const allowed = async (e: Env, origin: string) => (await worker.fetch(ask(origin), e)).headers.get('Access-Control-Allow-Origin');
    expect(await allowed(env(SITE), SITE)).toBe(SITE);
    expect(await allowed(env(OTHER), SITE)).toBeNull();
    expect(await allowed(env(), SITE)).toBeNull();
    expect(await allowed(env(), 'http://localhost:3000')).toBe('http://localhost:3000');
  });
});

describe("wrangler.toml's lists", () => {
  it("production allows the site's origin (its one entry), the preview its own once it has one", () => {
    expect([...parseOrigins(readWorkerConfig('production').vars.ALLOWED_ORIGINS as string)]).toEqual([CELLERY_ORIGIN]);
    expect(CELLERY_ORIGIN).toMatch(/^https:\/\//);
    expect(typeof readWorkerConfig('preview').vars.ALLOWED_ORIGINS).toBe('string');
    expect([...parseOrigins(readWorkerConfig('local').vars.ALLOWED_ORIGINS as string)]).toEqual([]);
  });
});
