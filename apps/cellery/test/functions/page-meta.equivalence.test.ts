// The two link-preview Functions against their golden, on the Functions build (page-meta-goldens.json):
// the same status, headers and bytes for every case, and the same requests to the Worker. The default
// Worker is the site's config (site.meta.ts, D71), which holds the recording's address, so nothing
// differs. Then the board previews: a Discord unfurl never shows more than the board's own page shows
// a stranger, and the build routes each path to the right Function.
import { readFileSync } from 'node:fs';
import { boardPageTitle } from '@tpg-kit/board';
import { TOURNAMENTS } from '@tpg-kit/bracket';
import { MOCK_BOARDS, MOCK_URLS } from '@tpg-kit/client/mock';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { goldenRecorder, inGroups, recording } from '../../../../tooling/vitest/goldens.test-utils';
import { SITE_META } from '../../src/site.meta';
import { BOARD_CASES, boardWorker, type PageAnswer, pageAnswer, SITE, TOURNAMENT_CASES, VAR_API } from './page-meta.test-utils';
import { buildFunctions, type RunningPages, shellHtml, startPages } from './pages.test-utils';

const GOLDEN_URL = new URL('../__fixtures__/page-meta-goldens.json', import.meta.url);
const GOLDEN = JSON.parse(readFileSync(GOLDEN_URL, 'utf8')) as { tournament: Record<string, PageAnswer>; board: Record<string, PageAnswer> };
const groups = inGroups({ tournament: TOURNAMENT_CASES.map((c) => c.id), board: BOARD_CASES.map((c) => c.id) });
const recorder = goldenRecorder(import.meta.url, '../__fixtures__/page-meta-goldens.json', groups);

let worker: ReturnType<typeof boardWorker>;
let sites: { default: RunningPages; var: RunningPages };

beforeAll(async () => {
  const script = await buildFunctions();
  worker = boardWorker();
  const outbound = (request: Request) => worker.outbound(request);
  const [plain, withVar] = await Promise.all([startPages({ script, outbound }), startPages({ script, outbound, vars: { CSV_API_URL: VAR_API } })]);
  sites = { default: plain, var: withVar };
});

afterAll(async () => {
  await Promise.all([sites?.default.dispose(), sites?.var.dispose()]);
});

describe('functions/closest/tournament against the golden', () => {
  it.skipIf(recording())('has a row for every case', () => {
    expect(Object.keys(GOLDEN.tournament)).toEqual(TOURNAMENT_CASES.map((c) => c.id));
  });
  it.each(TOURNAMENT_CASES.map((c) => [c.id, c] as const))('%s', async (id, c) => {
    const got = await pageAnswer(sites, worker, c);
    if (!recorder.record(groups.id('tournament', id), got)) expect(got).toEqual(GOLDEN.tournament[id]);
  });
});

describe('functions/leaderboard/[[path]] against the golden', () => {
  it.skipIf(recording())('has a row for every case', () => {
    expect(Object.keys(GOLDEN.board).sort()).toEqual(BOARD_CASES.map((c) => c.id).sort());
  });
  // One at a time: the fake Worker's log is per case.
  it.each(BOARD_CASES.map((c) => [c.id, c] as const))('%s', async (id, c) => {
    const got = await pageAnswer(sites, worker, c);
    if (!recorder.record(groups.id('board', id), got)) expect(got).toEqual(GOLDEN.board[id]);
  });
});

describe('a board link preview never shows more than the board shows a stranger', () => {
  /** The board page's own read, by a visitor who isn't signed in. */
  const strangerSees = async (slug: string) => (await worker.control.fetch(`${MOCK_URLS.worker}/leaderboards/${slug}`)).status === 200;
  const titleOf = (html: string) => html.match(/<meta property="og:title" content="([^"]*)"/)?.[1];

  const tabs = [undefined, 'map', 'rules', 'players'];
  const asks = [
    { who: 'a stranger', headers: {} as Record<string, string> },
    { who: "the owner's token and a cookie", headers: { authorization: 'OWNER', cookie: 'session=1' } },
    { who: "a member's token", headers: { authorization: 'MEMBER' } },
  ];

  it.each(MOCK_BOARDS.map((b) => [b.slug, b] as const))('%s', async (slug, board) => {
    const visible = await strangerSees(slug);
    for (const tab of tabs) {
      for (const ask of asks) {
        const headers = { ...ask.headers };
        if (headers.authorization) headers.authorization = `Bearer ${worker.control.tokenFor(headers.authorization === 'OWNER' ? 'owner' : 'member')}`;
        worker.log.length = 0;
        const res = await sites.default.fetch(new Request(`${SITE}/leaderboard/${slug}${tab ? `/${tab}` : ''}`, { headers }));
        const html = await res.text();
        const where = `${slug} ${tab ?? '(overview)'}, ${ask.who}`;
        // The Function asks anonymously, whoever opened the link.
        expect(
          worker.log.map((o) => [o.authorization, o.cookie]),
          where,
        ).toEqual([[false, false]]);
        if (visible) {
          expect(res.headers.get('x-tpg-board-preview'), where).toBe(slug);
          expect(titleOf(html), where).toBe(boardPageTitle(board.title, tab).replace(/&/g, '&amp;').replace(/"/g, '&quot;'));
        } else {
          expect(res.headers.get('x-tpg-board-preview'), where).toBeNull();
          expect(html, where).toBe(shellHtml());
          expect(html.includes(board.title), where).toBe(false);
        }
      }
    }
  });

  it('the mock holds boards of every kind a stranger can and cannot open', async () => {
    const seen = await Promise.all(MOCK_BOARDS.map((b) => strangerSees(b.slug)));
    expect(seen).toContain(true);
    expect(seen).toContain(false);
    expect(new Set(MOCK_BOARDS.map((b) => b.visibility ?? 'public'))).toEqual(new Set(['public', 'private', 'list']));
    expect(MOCK_BOARDS.some((b) => b.server)).toBe(true);
  });
});

describe('the Worker the board previews ask', () => {
  it("is the site's production Worker unless the deploy's CSV_API_URL says otherwise (D71)", async () => {
    worker.log.length = 0;
    await sites.default.fetch(new Request(`${SITE}/leaderboard/open-cup`));
    await sites.var.fetch(new Request(`${SITE}/leaderboard/open-cup`));
    expect(worker.log.map((o) => o.url)).toEqual([`${SITE_META.workers.production}/leaderboards/open-cup/meta`, `${VAR_API}leaderboards/open-cup/meta`]);
  });
});

describe('the Functions build', () => {
  it('routes each path to its Function, and the rest to the site', async () => {
    const get = (path: string) => sites.default.fetch(new Request(`${SITE}${path}`));
    // assets/[[path]]: a real asset passes, a missing one is an honest 404.
    expect((await get('/assets/app.js')).headers.get('content-type')).toBe('text/javascript');
    const missing = await get('/assets/index-OLD.css');
    expect([missing.status, missing.headers.get('cache-control'), await missing.text()]).toEqual([404, 'no-store', 'Not found']);
    // challonge/[slug]: a listed tournament is fetched from Challonge, anything else is a 404.
    worker.log.length = 0;
    const relayed = await get(`/challonge/${TOURNAMENTS[0].slug}`);
    expect(relayed.status).toBe(404); // the fake Worker answers Challonge's URL with a 404, which is relayed
    expect(worker.log.map((o) => o.url)).toEqual(['https://challonge.com/<tournament 0>/module']);
    expect((await get('/challonge/player-a-cup')).status).toBe(404);
    // the previews
    expect((await get('/closest/tournament')).headers.get('x-tpg-tournament-preview')).toBe(TOURNAMENTS[0].slug);
    expect((await get('/leaderboard/open-cup')).headers.get('x-tpg-board-preview')).toBe('open-cup');
    // any other page is the shell, untouched
    const other = await get('/tracker');
    expect([other.headers.get('etag'), await other.text()]).toEqual(['"shell-etag"', shellHtml()]);
  });

  it.skipIf(recording())("the golden holds no tournament's slug", () => {
    const text = readFileSync(GOLDEN_URL, 'utf8');
    for (const t of TOURNAMENTS) expect(text.includes(t.slug)).toBe(false);
  });
});
