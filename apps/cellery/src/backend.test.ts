// @vitest-environment jsdom
// The site's backends (D69, D70): which build talks to what. The production values are compared with
// where they come from, never shown.
import { describe, expect, it } from 'vitest';
import { backendProblem } from '../vite/backend-check';
import { backendMode, PRODUCTION_BOT_URL, READ_ONLY_NOTICE, WORKER_MODES } from './backend';
import { backendFor } from './site.config';
import { SITE_META } from './site.meta';

describe('backendMode', () => {
  it('is a Worker for the two Worker modes, and the mock for every other', () => {
    expect([backendMode(WORKER_MODES.preview), backendMode(WORKER_MODES.production)]).toEqual(['preview', 'production']);
    for (const mode of ['development', 'production', 'test', 'labs', '']) expect(backendMode(mode)).toBe('mock');
  });
});

describe('backendFor', () => {
  it('the mock: no Worker, and the mock bot (none given)', () => {
    expect(backendFor('mock')).toEqual({ backend: { kind: 'mock' } });
  });

  it('the preview: its Worker, and no bot (D69)', () => {
    const { backend, bot } = backendFor('preview');
    expect(backend).toMatchObject({ kind: 'worker', url: SITE_META.workers.preview });
    expect(bot).toBeUndefined();
  });

  it("production: the Worker at the site's API, and the site's bot", () => {
    const { backend, bot } = backendFor('production');
    expect(backend).toMatchObject({ kind: 'worker', url: SITE_META.workers.production });
    expect(bot).toEqual({ url: PRODUCTION_BOT_URL });
    // That it's the Worker's own domain, apps/worker's deploy.test.ts checks against its wrangler.toml.
    expect(SITE_META.workers.production).toMatch(/^https:\/\/[a-z0-9.-]+$/);
  });
});

describe("a Worker build's address (vite/backend-check.ts)", () => {
  it("refuses a Worker build while its Worker's address is unknown, and never a mock build", () => {
    expect(backendProblem(WORKER_MODES.preview, { production: 'https://worker.example.invalid', preview: '' })).toMatch(/preview Worker's address/);
    expect(backendProblem(WORKER_MODES.production, { production: '', preview: 'https://x.example.invalid' })).toMatch(/production Worker's address/);
    expect(backendProblem(WORKER_MODES.preview, { production: '', preview: 'https://preview.example.invalid' })).toBeNull();
    for (const mode of ['development', 'production', 'labs']) expect(backendProblem(mode, { production: '', preview: '' })).toBeNull();
  });

  it('builds production today; the preview once its Worker has an address (the runbook fills it in)', () => {
    expect(backendProblem(WORKER_MODES.production)).toBeNull();
    if (SITE_META.workers.preview === '') expect(backendProblem(WORKER_MODES.preview)).not.toBeNull();
    else {
      // the preview Worker's own https hostname, never production's, and never a workers.dev address
      // (that one names the account)
      expect(SITE_META.workers.preview).toMatch(/^https:\/\/[a-z0-9.-]+$/);
      expect(SITE_META.workers.preview).not.toMatch(/\.workers\.dev$/);
      expect(SITE_META.workers.preview === SITE_META.workers.production).toBe(false);
      expect(backendProblem(WORKER_MODES.preview)).toBeNull();
    }
  });
});

describe('the preview banner', () => {
  it("says it's a preview that can't change anything", () => {
    expect(READ_ONLY_NOTICE).toMatch(/preview/);
    expect(READ_ONLY_NOTICE).toMatch(/can't change anything/);
  });
});
