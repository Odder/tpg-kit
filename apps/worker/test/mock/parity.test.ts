// The parity script (scripts/parity.mjs), on the mock only: two mock worlds stand in for the
// preview and production Workers. It says "equal" where both answer alike and "different" where they
// don't, and prints nothing else: no path, no body, no header, no token. It only ever GETs, follows
// no redirect, and refuses a run it can't make before asking anything.
import { CAST, createMockApi, type MockControl } from '@tpg-kit/client/mock';
import { describe, expect, it } from 'vitest';
import { compare, main, parseArgs, parseList } from '../../scripts/parity.mjs';

const PREVIEW = 'https://preview.example.invalid';
const PRODUCTION = 'https://production.example.invalid';

/** Two worlds at the two addresses, the same unless `edit` changes the preview's; and every request either got. */
function worlds(edit?: (control: MockControl) => void) {
  const preview = createMockApi({ baseUrl: PREVIEW }).control;
  const production = createMockApi({ baseUrl: PRODUCTION }).control;
  edit?.(preview);
  const asked: { url: string; method: string; redirect?: string; auth: string | null }[] = [];
  const fetch = async (url: string, init?: RequestInit) => {
    asked.push({ url, method: init?.method ?? 'GET', redirect: init?.redirect, auth: new Headers(init?.headers).get('Authorization') });
    return (url.startsWith(PREVIEW) ? preview : production).fetch(url, init);
  };
  return { preview, production, fetch: fetch as typeof globalThis.fetch, asked };
}

const PATHS = [
  '/csvs',
  '/games-directory',
  '/leaderboards/open-cup/meta',
  '/leaderboards/spring-cup/meta',
  '/leaderboards/open-cup',
  '/fairdraw/MockDraw1',
  '/s/MockLnk1',
  '/nowhere',
];
const SIGNED_IN = ['/me', '/aliases', '/backups/me/contexts'];

describe('compare', () => {
  it('finds two worlds alike equal, signed out and signed in, and asks each the same GETs once, following no redirect', async () => {
    const w = worlds();
    expect(await compare({ preview: PREVIEW, production: PRODUCTION, paths: PATHS, fetch: w.fetch })).toEqual(PATHS.map(() => 'equal'));
    expect(w.asked.map((a) => a.url)).toEqual(PATHS.flatMap((p) => [`${PREVIEW}${p}`, `${PRODUCTION}${p}`]));
    expect(w.asked.every((a) => a.method === 'GET' && a.redirect === 'manual' && a.auth === null)).toBe(true);
    // the same account on both: the token the two worlds give the same person (the mock's seeded random)
    const token = w.preview.tokenFor('member');
    expect(w.production.tokenFor('member')).toBe(token);
    const signed = await compare({ preview: PREVIEW, production: PRODUCTION, paths: SIGNED_IN, token, fetch: w.fetch });
    expect(signed).toEqual(SIGNED_IN.map(() => 'equal'));
    expect(w.asked.slice(PATHS.length * 2).every((a) => a.auth === `Bearer ${token}`)).toBe(true);
  });

  it('finds an answer that differs different: another body, another status, or no answer', async () => {
    const w = worlds((c) =>
      c.edit((s) => {
        s.csvs.delete(CAST.owner.id);
        const board = s.boards.get('open-cup')!;
        board.meta = { ...board.meta, title: 'Renamed on one side' };
      }),
    );
    expect(await compare({ preview: PREVIEW, production: PRODUCTION, paths: PATHS, fetch: w.fetch })).toEqual([
      'different',
      'equal',
      'different',
      'equal',
      'equal',
      'equal',
      'equal',
      'equal',
    ]);
    // the preview down: different, never a throw
    w.preview.fail('*', 'network');
    expect(await compare({ preview: PREVIEW, production: PRODUCTION, paths: ['/csvs'], fetch: w.fetch })).toEqual(['different']);
    // a status alone: the same body under another status is different
    const statusOnly = async (url: string) => new Response('x', { status: url.startsWith(PREVIEW) ? 200 : 404 });
    expect(await compare({ preview: PREVIEW, production: PRODUCTION, paths: ['/x'], fetch: statusOnly as typeof globalThis.fetch })).toEqual(['different']);
  });

  it('finds two unanswered requests different, not equal: a pass against two wrong addresses never reads as a match', async () => {
    const asked: string[] = [];
    const down = async (url: string) => {
      asked.push(url);
      throw new TypeError('fetch failed');
    };
    expect(await compare({ preview: PREVIEW, production: PRODUCTION, paths: ['/csvs', '/me'], fetch: down as typeof globalThis.fetch })).toEqual([
      'different',
      'different',
    ]);
    expect(asked.length).toBe(4);
    // and the command line says so: exit 1, nothing equal
    const lines: string[] = [];
    const code = await main(['--preview', PREVIEW, '--production', PRODUCTION, '--list', 'gets.txt'], {
      fetch: down as typeof globalThis.fetch,
      env: {},
      read: () => '/csvs\n/me',
      print: (l: string) => lines.push(l),
    });
    expect([code, lines]).toEqual([1, ['#1 different', '#2 different', '0 equal, 2 different, of 2, signed out.']]);
  });
});

describe('main', () => {
  const run = async (argv: string[], o: { text?: string; token?: string; edit?: (c: MockControl) => void } = {}) => {
    const w = worlds(o.edit);
    const lines: string[] = [];
    const code = await main(argv, {
      fetch: w.fetch,
      env: o.token ? { PARITY_TOKEN: o.token } : {},
      read: () => o.text ?? '',
      print: (l: string) => lines.push(l),
    });
    return { code, lines, asked: w.asked, w };
  };
  const ARGS = ['--', '--preview', PREVIEW, '--production', PRODUCTION, '--list', 'gets.txt'];

  it('prints a verdict a request and a count, and nothing of what it asked or got', async () => {
    const text = `# the board pages\n${PATHS.join('\n')}\n\n${SIGNED_IN.join('\r\n')}\n`;
    const token = createMockApi().control.tokenFor('member');
    const r = await run(ARGS, { text, token, edit: (c) => c.edit((s) => s.csvs.delete(CAST.owner.id)) });
    expect(r.code).toBe(1);
    expect(r.lines).toEqual([
      '#1 different',
      ...PATHS.slice(1).map((_, i) => `#${i + 2} equal`),
      ...SIGNED_IN.map((_, i) => `#${PATHS.length + i + 1} equal`),
      `${PATHS.length + SIGNED_IN.length - 1} equal, 1 different, of ${PATHS.length + SIGNED_IN.length}, signed in.`,
    ]);
    const printed = r.lines.join('\n');
    for (const secret of [token, ...PATHS, ...SIGNED_IN, 'spring-cup', 'player-', PREVIEW, PRODUCTION, '{', 'Bearer'])
      expect(printed.includes(secret), secret).toBe(false);
    expect(r.asked.length).toBe((PATHS.length + SIGNED_IN.length) * 2);
  });

  it('exits 0 when every answer is equal, signed out', async () => {
    const r = await run(ARGS, { text: PATHS.join('\n') });
    expect([r.code, r.lines.at(-1)]).toEqual([0, `${PATHS.length} equal, 0 different, of ${PATHS.length}, signed out.`]);
  });

  it('refuses, asking nothing, a run it can’t make: and says why without the list’s text', async () => {
    const refusals: [string[], string, RegExp][] = [
      [[], '', /--preview is missing/],
      [['--preview', PREVIEW, '--production', PRODUCTION], '', /--list is missing/],
      [['--preview', 'http://preview.example.invalid', '--production', PRODUCTION, '--list', 'f'], '/csvs', /--preview must be https/],
      [['--preview', `${PREVIEW}/csvs`, '--production', PRODUCTION, '--list', 'f'], '/csvs', /an origin, nothing after it/],
      [['--preview', PREVIEW, '--production', PREVIEW, '--list', 'f'], '/csvs', /the same Worker/],
      [['--preview', PREVIEW, '--production', PRODUCTION, '--list', 'f', '--method', 'POST'], '/csvs', /--method isn't an option/],
      [ARGS, '/csvs\nhttps://elsewhere.example.invalid/secret-path', /line 2 of the list isn't a path/],
      [ARGS, '/csvs\n//elsewhere.example.invalid/x', /line 2 of the list isn't a path/],
      [ARGS, '# nothing\n\n', /holds no path/],
    ];
    for (const [argv, text, why] of refusals) {
      const r = await run(argv, { text });
      expect(r.code, argv.join(' ')).toBe(2);
      expect(r.lines.length).toBe(1);
      expect(r.lines[0]).toMatch(why);
      expect(r.lines[0].includes('secret-path') || r.lines[0].includes('elsewhere')).toBe(false);
      expect(r.asked).toEqual([]);
    }
    // localhost may be http (a local Worker)
    expect(parseArgs(['--preview', 'http://localhost:4119', '--production', 'http://127.0.0.1:8787', '--list', 'f'])).toEqual({
      preview: 'http://localhost:4119',
      production: 'http://127.0.0.1:8787',
      list: 'f',
    });
    expect(parseList(' /a \n#x\n/b')).toEqual({ paths: ['/a', '/b'] });
  });
});
