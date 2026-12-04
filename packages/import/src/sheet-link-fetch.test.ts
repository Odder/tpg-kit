// fetchSheet takes the fetch. It must ask for the tab's CSV export, without cookies and past any
// cache (sheet-link.test.ts covers the answers and the errors).
import { describe, expect, it, vi } from 'vitest';
import type { FetchLike } from './fetch';
import { fetchSheet } from './sheet-link';

describe('fetchSheet', () => {
  it('asks for the export without cookies and past any cache, and reads the title Google sends', async () => {
    const fetch = vi.fn<FetchLike>(async () => ({
      ok: true,
      status: 200,
      headers: {
        get: (name: string) =>
          name === 'content-type'
            ? 'text/csv; charset=utf-8'
            : name === 'content-disposition'
              ? `attachment; filename="Pictures-Tab.csv"; filename*=UTF-8''My%20Pictures%20-%20Europe.csv`
              : null,
      },
      text: async () => 'a,b\n1,2',
      json: async () => ({}),
    }));
    const out = await fetchSheet('https://docs.google.com/spreadsheets/d/abcdef/edit#gid=7', fetch);
    expect(fetch.mock.calls).toEqual([['https://docs.google.com/spreadsheets/d/abcdef/export?format=csv&gid=7', { credentials: 'omit', cache: 'no-store' }]]);
    expect(out).toEqual({ text: 'a,b\n1,2', title: 'My Pictures - Europe' });
  });
});
