// Short links: the open-redirect guard is the whole security model of an anonymous
// shortener (short/types.ts:6-9), so a code may only ever resolve to a page of the app, as the
// ALLOWED_ORIGINS var names it (D71), or a localhost one. The contract suite covers the happy path,
// one foreign origin and the length cap; this pins the guard's edges, on the handlers with an
// in-memory bucket.
import { beforeEach, describe, expect, it } from 'vitest';
import { useAllowedOrigins } from '../src/lib/cors';
import { handleCreateShortLink } from '../src/short/create';
import { handleResolveShortLink } from '../src/short/resolve';
import type { Env } from '../src/types';

const SITE = 'https://site.example.invalid';

function memoryBucket() {
  const objects = new Map<string, string>();
  return {
    objects,
    async head(key: string) {
      return objects.has(key) ? { key } : null;
    },
    async get(key: string) {
      const body = objects.get(key);
      return body === undefined ? null : { key, json: async () => JSON.parse(body) };
    },
    async put(key: string, value: string) {
      objects.set(key, value);
      return { key };
    },
  };
}

let bucket: ReturnType<typeof memoryBucket>;
let env: Env;

beforeEach(() => {
  bucket = memoryBucket();
  env = { CSV_BUCKET: bucket, ALLOWED_ORIGINS: SITE } as unknown as Env;
  useAllowedOrigins(env);
});

async function shorten(url: unknown, origin?: string) {
  const request = new Request('https://api.example.invalid/s', {
    method: 'POST',
    headers: origin ? { Origin: origin } : {},
    body: JSON.stringify({ url }),
  });
  const res = await handleCreateShortLink(request, env);
  return { status: res.status, body: res.status === 200 ? ((await res.json()) as { code: string; short_url: string }) : await res.text() };
}

describe('POST /s: the open-redirect guard', () => {
  it("stores a page of the app's own origin, its short URL on the page that asked", async () => {
    const r = await shorten(`${SITE}/analysis/proximity?s=abc`, SITE);
    expect(r.status).toBe(200);
    const { code, short_url } = r.body as { code: string; short_url: string };
    expect(short_url).toBe(`${SITE}/s/${code}`);
    expect(JSON.parse(bucket.objects.get(`short/${code}.json`)!)).toMatchObject({ schema_version: 1, url: `${SITE}/analysis/proximity?s=abc` });
  });

  it('refuses every other origin, however close it looks, and stores nothing', async () => {
    for (const url of [
      'https://elsewhere.example.invalid/x',
      'https://site.example.invalid.evil.example/x',
      'https://evil.example/https://site.example.invalid/',
      'https://site.example.invalid@evil.example/x',
      'http://site.example.invalid/x',
      'https://site.example.invalid:8443/x',
      'https://sub.site.example.invalid/x',
      'http://localhost.evil.example/x',
      'http://evil.example/?localhost',
      'javascript:alert(1)',
      'data:text/html,<script>alert(1)</script>',
    ]) {
      expect([url, await shorten(url, SITE)]).toEqual([url, { status: 400, body: 'URL must point to this app' }]);
    }
    expect(bucket.objects.size).toBe(0);
  });

  it("refuses what isn't an absolute URL", async () => {
    for (const url of ['//evil.example/x', '/analysis', 'site.example.invalid/x']) {
      expect(await shorten(url, SITE)).toEqual({ status: 400, body: 'Not a valid URL' });
    }
    expect(await shorten(42, SITE)).toEqual({ status: 400, body: 'Missing "url"' });
    expect(await shorten('   ', SITE)).toEqual({ status: 400, body: 'Missing "url"' });
  });

  it('takes any localhost origin, as the CORS allow-list does', async () => {
    for (const origin of ['http://localhost:5173', 'http://tpg-tools.localhost', 'http://127.0.0.1:3000']) {
      const r = await shorten(`${origin}/x`, origin);
      expect([origin, r.status, (r.body as { short_url: string }).short_url.startsWith(`${origin}/s/`)]).toEqual([origin, 200, true]);
    }
  });

  it("puts the short URL on the destination's origin when the caller's isn't the app's", async () => {
    for (const origin of [undefined, 'https://evil.example']) {
      const r = await shorten(`${SITE}/x`, origin);
      expect((r.body as { short_url: string }).short_url.startsWith(`${SITE}/s/`)).toBe(true);
    }
  });

  it("allows only localhost where ALLOWED_ORIGINS names nothing (the preview's, until its origin is in)", async () => {
    env = { CSV_BUCKET: bucket, ALLOWED_ORIGINS: '' } as unknown as Env;
    useAllowedOrigins(env);
    expect((await shorten(`${SITE}/x`, SITE)).status).toBe(400);
    expect((await shorten('http://localhost:5173/x')).status).toBe(200);
  });

  it('caps the URL at 4096 characters', async () => {
    expect((await shorten(`${SITE}/${'x'.repeat(4096 - SITE.length - 1)}`)).status).toBe(200);
    expect(await shorten(`${SITE}/${'x'.repeat(4096 - SITE.length)}`)).toEqual({ status: 413, body: 'URL exceeds 4096 characters' });
  });
});

describe('GET /s/:code', () => {
  it('302s to the stored URL, never cached', async () => {
    bucket.objects.set('short/AbcDefG.json', JSON.stringify({ schema_version: 1, url: `${SITE}/x`, created_ms: 1 }));
    const res = await handleResolveShortLink(env, 'AbcDefG');
    expect([res.status, res.headers.get('Location'), res.headers.get('Cache-Control')]).toEqual([302, `${SITE}/x`, 'no-store, max-age=0']);
  });

  it("302s to the URL as the guard parsed it, never the raw string: a backslash before an '@' can't name another host", async () => {
    // WHATWG reads the backslash as a slash, so the guard took the app's origin; a parser that took
    // it as userinfo would read evil.example.invalid as the host. The redirect says what the guard read.
    const tricks: [string, string][] = [
      [`${SITE}\\@evil.example.invalid/x`, `${SITE}/@evil.example.invalid/x`],
      [`${SITE}\\\\@evil.example.invalid`, `${SITE}//@evil.example.invalid`],
      [`${SITE.toUpperCase()}/Shouted`, `${SITE}/Shouted`],
      [`${SITE}:443/default-port`, `${SITE}/default-port`],
      [`${SITE}/a b`, `${SITE}/a%20b`],
    ];
    for (const [stored, href] of tricks) {
      const r = await shorten(stored, SITE);
      expect(r.status, stored).toBe(200);
      const { code } = r.body as { code: string };
      expect(JSON.parse(bucket.objects.get(`short/${code}.json`)!).url).toBe(stored);
      const res = await handleResolveShortLink(env, code);
      expect([res.status, res.headers.get('Location')], stored).toEqual([302, href]);
      expect(new URL(res.headers.get('Location')!).origin).toBe(SITE);
    }
  });

  it("is a 404 for a code that can't be one, isn't there, or holds no URL, or a URL that doesn't parse", async () => {
    bucket.objects.set('short/Broken1.json', '{');
    bucket.objects.set('short/NoUrl12.json', JSON.stringify({ schema_version: 1 }));
    bucket.objects.set('short/BadUrl1.json', JSON.stringify({ schema_version: 1, url: 'not a url', created_ms: 1 }));
    for (const code of ['a b', '../x', 'abc', 'NotThere', 'Broken1', 'NoUrl12', 'BadUrl1']) {
      const res = await handleResolveShortLink(env, code);
      expect([code, res.status, await res.text()]).toEqual([code, 404, 'Short link not found']);
    }
  });
});
