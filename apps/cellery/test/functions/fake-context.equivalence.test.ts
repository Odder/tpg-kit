// The assets and Challonge Functions against their golden (functions-goldens.json): the same answer
// for every case. The Challonge allow-list is @tpg-kit/bracket's TOURNAMENTS (D71), which holds the
// recording's two slugs, so nothing differs.
import { readFileSync } from 'node:fs';
import { TOURNAMENTS } from '@tpg-kit/bracket';
import { describe, expect, it } from 'vitest';
import { goldenRecorder, inGroups, recording } from '../../../../tooling/vitest/goldens.test-utils';
import { onRequest as assets } from '../../functions/assets/[[path]]';
import { onRequestGet as challonge } from '../../functions/challonge/[slug]';
import { ASSET_CASES, assetAnswer, CHALLONGE_CASES, challongeAnswer, type PagesHandler } from './fake-context.test-utils';

const groups = inGroups({ assets: ASSET_CASES.map((c) => c.id), challonge: CHALLONGE_CASES.map((c) => c.id) });
const recorder = goldenRecorder(import.meta.url, '../__fixtures__/functions-goldens.json', groups);

const GOLDEN = JSON.parse(readFileSync(new URL('../__fixtures__/functions-goldens.json', import.meta.url), 'utf8')) as {
  assets: Record<string, unknown>;
  challonge: Record<string, unknown>;
};

describe('functions/assets/[[path]] against the golden', () => {
  it.skipIf(recording())('has a row for every case', () => {
    expect(Object.keys(GOLDEN.assets)).toEqual(ASSET_CASES.map((c) => c.id));
  });
  it.each(ASSET_CASES.map((c) => [c.id, c] as const))('%s', async (id, c) => {
    const got = await assetAnswer(assets as PagesHandler, c);
    if (!recorder.record(groups.id('assets', id), got)) expect(got).toEqual(GOLDEN.assets[id]);
  });
  it('never lets a miss be cached', async () => {
    const res = await assets({ next: async () => new Response('<html></html>', { headers: { 'Content-Type': 'text/html' } }) });
    expect(res.status).toBe(404);
    expect(res.headers.get('cache-control')).toBe('no-store');
  });
});

describe('functions/challonge/[slug] against the golden', () => {
  it.skipIf(recording())('has a row for every case', () => {
    expect(Object.keys(GOLDEN.challonge)).toEqual(CHALLONGE_CASES.map((c) => c.id));
  });
  it.each(CHALLONGE_CASES.map((c) => [c.id, c] as const))('%s', async (id, c) => {
    const got = await challongeAnswer(challonge as PagesHandler, c);
    if (!recorder.record(groups.id('challonge', id), got)) expect(got).toEqual(GOLDEN.challonge[id]);
  });
  it('relays every tournament the tournament page knows (D71: its registry), and nothing else', async () => {
    for (const t of TOURNAMENTS) {
      const answer = await challongeAnswer(challonge as PagesHandler, { id: 'listed', slug: t.slug });
      expect(answer.status).toBe(200);
      expect(answer.fetched).toHaveLength(1);
    }
    for (const slug of [`${TOURNAMENTS[0].slug}x`, TOURNAMENTS[0].slug.slice(1), ' ', 'module', 'player-a/module']) {
      const answer = await challongeAnswer(challonge as PagesHandler, { id: 'unlisted', slug });
      expect([answer.status, answer.fetched]).toEqual([404, []]);
    }
  });
  it.skipIf(recording())("the golden holds no tournament's slug", () => {
    const text = readFileSync(new URL('../__fixtures__/functions-goldens.json', import.meta.url), 'utf8');
    for (const t of TOURNAMENTS) expect(text.includes(t.slug)).toBe(false);
  });
});
