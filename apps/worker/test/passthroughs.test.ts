// The passthroughs (routes/official.ts and routes/sheets.ts): each
// forwards only what its allow-list names, so neither is an open proxy. The contract suite covers
// a forwarded read of each, the relayed 429, the 502 and one refused path; this pins the edges.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { URL } from 'node:url';
import { readFileSync } from 'node:fs';
import { handleOfficialProxy } from '../src/routes/official';
import { handleSheetsProxy } from '../src/routes/sheets';

const fetchMock = vi.fn();
beforeEach(() => {
  fetchMock.mockReset();
  fetchMock.mockImplementation(async () => new Response('{"ok":true}', { status: 200, headers: { 'Content-Type': 'application/json; charset=utf-8' } }));
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe('GET /official/*', () => {
  it('forwards the read endpoints the app uses, with their query, and relays the answer', async () => {
    for (const path of ['games', 'players', 'rounds/12', 'pending/3', 'submissions/game/1/round/2', 'submissions/user/77', 'submissions/user/77/game/5']) {
      const res = await handleOfficialProxy(path, '?page=2');
      expect([path, res.status, res.headers.get('Content-Type'), await res.text()]).toEqual([path, 200, 'application/json; charset=utf-8', '{"ok":true}']);
    }
    expect(fetchMock.mock.calls.map(([url]) => url)).toContain('https://travelpicsgame.com/api/v1/submissions/user/77/game/5?page=2');
  });

  it('forwards nothing else', async () => {
    for (const path of [
      'games/1',
      'rounds/x',
      'rounds/1/../../admin',
      'rounds%2F1',
      '../v2/games',
      'players/',
      'submissions/user/a%20b',
      'https://evil.example/',
      'games?x=1',
    ]) {
      const res = await handleOfficialProxy(path, '');
      expect([path, res.status]).toEqual([path, 404]);
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('GET /sheets/:sheetId/:gid', () => {
  // The handler's own list (sheets.ts:7-10): the client's SEASON_SHEETS ids, which this program can't import.
  const list = /new Set\(\[([^\]]*)\]\)/.exec(readFileSync(new URL('../src/routes/sheets.ts', import.meta.url), 'utf8'))![1];
  const allowed = [...list.matchAll(/'([\w-]+)'/g)].map((m) => m[1]);

  it("forwards the official seasons' sheets only, as CSV, cached five minutes", async () => {
    expect(new Set(allowed).size).toBe(2);
    for (const id of new Set(allowed)) {
      const res = await handleSheetsProxy(id, '0');
      expect([res.status, res.headers.get('Content-Type'), res.headers.get('Cache-Control')]).toEqual([200, 'text/csv; charset=utf-8', 'public, max-age=300']);
    }
    for (const [id, gid] of [
      ['another-sheet-id', '0'],
      [allowed[0], 'x'],
      [allowed[0], '1;2'],
    ]) {
      expect((await handleSheetsProxy(id, gid)).status).toBe(404);
    }
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("is a 502 when the upstream can't be reached", async () => {
    fetchMock.mockRejectedValue(new Error('down'));
    expect((await handleSheetsProxy(allowed[0], '0')).status).toBe(502);
    expect((await handleOfficialProxy('games', '')).status).toBe(502);
  });
});
