// The two link-preview Functions' cases: functions/closest/tournament.ts and
// functions/leaderboard/[[path]].ts, played on the Functions build (pages.test-utils.ts) with the
// mock's world as the Worker the board Function asks. page-meta.equivalence.test.ts plays them and
// compares with the golden.
//
// The tournaments are asked for by their place in @tpg-kit/bracket's TOURNAMENTS, and every answer
// is written with their slugs masked (fake-context.test-utils.ts), so the golden holds none. The
// boards are the mock's (synthetic: the mock's cast and servers).

import { TOURNAMENTS } from '@tpg-kit/bracket';
import { createMockApi, MOCK_URLS } from '@tpg-kit/client/mock';
import { mask } from './fake-context.test-utils';
import type { RunningPages } from './pages.test-utils';

/** The site's address in the cases (any origin: the Functions build URLs from the request's). */
export const SITE = 'https://site.example.invalid';

/** The Worker address the `var` cases set CSV_API_URL to (a trailing slash, which the Function drops). */
export const VAR_API = 'https://worker.example.invalid/';

/** A board slug whose meta the fake Worker answers badly, and how. */
export const FAULTS = {
  'fault-500': 'a 500',
  'fault-network': 'a network failure',
  'fault-slow': 'an answer after 2.5 s (the Function waits 1.5 s)',
  'fault-not-json': 'a body that is not JSON',
  'fault-null': 'JSON null',
  'fault-no-title': 'JSON without a title',
  'fault-blank-title': 'a blank title',
  'fault-number-title': 'a title that is a number',
} as const;

/** A request the Functions made, as the golden holds it. */
export interface Outbound {
  method: string;
  url: string;
  accept: string | null;
  /** Whether the request carried credentials: it never should. */
  authorization: boolean;
  cookie: boolean;
}

/** The Worker the board Function asks: the mock's, with the faults above. */
export function boardWorker() {
  const { control } = createMockApi();
  const log: Outbound[] = [];
  async function outbound(request: Request): Promise<Response> {
    const url = new URL(request.url);
    log.push({
      method: request.method,
      url: mask(request.url),
      accept: request.headers.get('accept'),
      authorization: request.headers.has('authorization'),
      cookie: request.headers.has('cookie'),
    });
    const meta = url.pathname.match(/^\/leaderboards\/([^/]+)\/meta$/);
    if (!meta) return new Response('not a route the Functions read', { status: 404 });
    const slug = decodeURIComponent(meta[1]);
    const json = (body: string) => new Response(body, { headers: { 'Content-Type': 'application/json' } });
    switch (slug) {
      case 'fault-500':
        return new Response('Internal error', { status: 500 });
      case 'fault-network':
        throw new TypeError('fetch failed');
      case 'fault-slow':
        await new Promise((r) => setTimeout(r, 2500));
        return json('{"title":"Slow Cup"}');
      case 'fault-not-json':
        return new Response('<html>not json</html>', { headers: { 'Content-Type': 'text/html' } });
      case 'fault-null':
        return json('null');
      case 'fault-no-title':
        return json('{"status":"live"}');
      case 'fault-blank-title':
        return json('{"title":"   "}');
      case 'fault-number-title':
        return json('{"title":5}');
    }
    // The mock's Worker, with the request's own headers: if the Function sent credentials, the mock
    // would answer for that account.
    return control.fetch(`${MOCK_URLS.worker}${url.pathname}`, { method: request.method, headers: [...request.headers] });
  }
  return { control, outbound, log };
}

export interface PageCase {
  id: string;
  path: string;
  method?: string;
  headers?: Record<string, string>;
  /** Which deploy: no CSV_API_URL (the default Worker), or CSV_API_URL set (VAR_API). Default `default`. */
  deploy?: 'default' | 'var';
}

const tournamentPath = (i: number) => `/closest/tournament?t=${TOURNAMENTS[i].slug}`;

export const TOURNAMENT_CASES: PageCase[] = [
  { id: 'tournament: a bare link is the current tournament', path: '/closest/tournament' },
  ...TOURNAMENTS.map((_, i) => ({ id: `tournament: ?t= tournament ${i}`, path: tournamentPath(i) })),
  { id: 'tournament: an unknown ?t= is the current tournament', path: '/closest/tournament?t=player-a-cup' },
  { id: 'tournament: an empty ?t=', path: '/closest/tournament?t=' },
  { id: 'tournament: other query keys stay out of the canonical URL', path: `${tournamentPath(TOURNAMENTS.length - 1)}&tab=bracket#x` },
  { id: 'tournament: a trailing slash', path: '/closest/tournament/' },
  { id: 'tournament: HEAD is left alone', path: tournamentPath(0), method: 'HEAD' },
  { id: 'tournament: POST is left alone', path: tournamentPath(0), method: 'POST' },
  { id: 'tournament: a non-HTML answer is left alone', path: tournamentPath(0), headers: { 'x-test-asset': 'json' } },
  { id: 'tournament: an HTML 404 is rewritten too', path: tournamentPath(0), headers: { 'x-test-asset': 'html-404' } },
  { id: 'tournament: a page without the tags', path: tournamentPath(0), headers: { 'x-test-asset': 'bare-html' } },
  { id: 'tournament: another page under /closest is not this Function', path: '/closest/single' },
];

/** The mock's boards, by what an anonymous visitor can open (the mock's seed, packages/client mock/seed.ts). */
const BOARDS = ['open-cup', 'spring-cup', 'autumn-cup', 'winter-cup', 'hidden-cup', 'list-cup', 'pending-cup', 'muted-cup'];

export const BOARD_CASES: PageCase[] = [
  ...BOARDS.map((slug) => ({ id: `board: ${slug}`, path: `/leaderboard/${slug}` })),
  ...BOARDS.map((slug) => ({ id: `board: ${slug}, its map`, path: `/leaderboard/${slug}/map` })),
  { id: 'board: open-cup, the rules', path: '/leaderboard/open-cup/rules' },
  { id: 'board: open-cup, an unknown tab is the overview', path: '/leaderboard/open-cup/no-such-tab' },
  { id: 'board: open-cup, a deeper path', path: '/leaderboard/open-cup/map/full?x=1#y' },
  { id: 'board: open-cup, a trailing slash', path: '/leaderboard/open-cup/' },
  { id: 'board: open-cup, from the Pages variable', path: '/leaderboard/open-cup', deploy: 'var' },
  { id: 'board: hidden-cup, from the Pages variable', path: '/leaderboard/hidden-cup', deploy: 'var' },
  { id: 'board: a board nobody published', path: '/leaderboard/player-a-board' },
  { id: 'board: an upper-case slug is no board (never fetched)', path: '/leaderboard/Open-Cup' },
  { id: 'board: a one-letter slug is no board (never fetched)', path: '/leaderboard/a' },
  { id: 'board: /leaderboard alone', path: '/leaderboard' },
  { id: 'board: an encoded slug', path: '/leaderboard/open%2Dcup' },
  {
    id: "board: the owner's token and a cookie on a private board's link",
    path: '/leaderboard/hidden-cup',
    headers: { authorization: 'Bearer OWNER', cookie: 'session=1' },
  },
  {
    id: "board: the owner's token and a cookie on a public board's link",
    path: '/leaderboard/open-cup',
    headers: { authorization: 'Bearer OWNER', cookie: 'session=1' },
  },
  { id: "board: a member's token on a server board's link", path: '/leaderboard/spring-cup', headers: { authorization: 'Bearer MEMBER' } },
  { id: 'board: HEAD is left alone', path: '/leaderboard/open-cup', method: 'HEAD' },
  { id: 'board: POST is left alone', path: '/leaderboard/open-cup', method: 'POST' },
  { id: 'board: a non-HTML answer is left alone (never fetched)', path: '/leaderboard/open-cup', headers: { 'x-test-asset': 'json' } },
  { id: 'board: a page without the tags', path: '/leaderboard/open-cup', headers: { 'x-test-asset': 'bare-html' } },
  ...Object.entries(FAULTS).map(([slug, what]) => ({ id: `board: the Worker answers ${what}`, path: `/leaderboard/${slug}` })),
];

/** A board link's tokens are the cast's: `OWNER` and `MEMBER` stand for theirs (signed in on the mock). */
function headersOf(c: PageCase, control: ReturnType<typeof boardWorker>['control']): Record<string, string> {
  const out = { ...c.headers };
  if (out.authorization === 'Bearer OWNER') out.authorization = `Bearer ${control.tokenFor('owner')}`;
  if (out.authorization === 'Bearer MEMBER') out.authorization = `Bearer ${control.tokenFor('member')}`;
  return out;
}

/** A case's answer, as the golden holds it. */
export interface PageAnswer {
  status: number;
  headers: [string, string][];
  body: string;
  outbound: Outbound[];
}

/** What the site answers for a case: `sites` are the two deploys (no variable, and CSV_API_URL set). */
export async function pageAnswer(
  sites: { default: RunningPages; var: RunningPages },
  worker: ReturnType<typeof boardWorker>,
  c: PageCase,
): Promise<PageAnswer> {
  worker.log.length = 0;
  const site = sites[c.deploy ?? 'default'];
  const res = await site.fetch(new Request(`${SITE}${c.path}`, { method: c.method ?? 'GET', headers: headersOf(c, worker.control) }));
  return {
    status: res.status,
    headers: [...res.headers].map(([k, v]) => [k, mask(v)]),
    body: mask(await res.text()),
    outbound: [...worker.log],
  };
}
