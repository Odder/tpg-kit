// The board against its golden (D44, D60): every case in board.cases.test-utils.tsx, played on the
// page, must record exactly what the golden holds (__fixtures__/board-goldens.json, over the mock's
// synthetic world): the same <body> after every step, the same requests, canvases and logs, the same
// localStorage at the end.
//
// Set up as when recorded: Date frozen at the mock's clock before anything loads (the demo boards'
// feed takes its epoch when its module loads, as the recording's did), the site's modules the world's
// stand-ins (boards.mocks.test-utils.ts). The page runs on a test site with the verifier's tool, so
// its links to a draw resolve; board.links.test.tsx has the site without it.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setFlagOverride } from '@tpg-kit/shell/flags';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import {
  firstDifference,
  fromGoldens,
  type Goldens,
  goldenRecorder,
  play,
  RECORDED_WITH_ROUTER,
  recording,
  RUNS,
} from '../../../tooling/vitest/equiv.test-utils';
import goldenFile from './__fixtures__/board-goldens.json';
import { boardCases } from './board.cases.test-utils';
import { VERIFY } from './boards.site.test-utils';
import { globalFetches } from './boards.world.test-utils';
import { grouped } from './cases.test-utils';
import { CHANNELS, equivalence, onTheTestSite, portKit } from './equivalence.test-utils';
import { Leaderboard } from './Leaderboard';

vi.hoisted(() => {
  // 2030-03-14 12:00 UTC, the mock's clock (MOCK_EPOCH), before any module reads Date.
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(Date.UTC(2030, 2, 14, 12, 0, 0));
});
vi.mock('@tpg-kit/shell/api', async () => (await import('./boards.mocks.test-utils')).apiMock());
vi.mock('@tpg-kit/shell/auth', async (o) => (await import('./boards.mocks.test-utils')).authMock(await o()));
vi.mock('@tpg-kit/shell/sources', async (o) => (await import('./boards.mocks.test-utils')).sourcesMock(await o()));
vi.mock('@tpg-kit/shell/tracker', async (o) => (await import('./boards.mocks.test-utils')).trackerMock(await o()));
vi.mock('@tpg-kit/geo-wasm', async (o) => (await import('./boards.mocks.test-utils')).wasmMock(await o()));
vi.mock('@tpg-kit/shell/markdown', async () => (await import('./boards.mocks.test-utils')).markdownMock());
vi.mock('maplibre-gl', async () => (await import('./boards.mocks.test-utils')).maplibreMock());
// The Scoring, Map, 5K and Head to head tabs at their placeholders, as when recorded (board.tabs.equivalence.test.tsx plays the real ones).
vi.mock('./leaderboard/ScoringTab', async () => (await import('./boards.mocks.test-utils')).placeholderMock());
vi.mock('./leaderboard/MapTab', async () => (await import('./boards.mocks.test-utils')).placeholderMock());
vi.mock('./leaderboard/FiveKTab', async () => (await import('./boards.mocks.test-utils')).placeholderMock());
vi.mock('./leaderboard/HeadToHeadTab', async () => (await import('./boards.mocks.test-utils')).placeholderMock());

const goldens = goldenFile as unknown as Goldens;
const all = boardCases(portKit(Leaderboard));
const SRC = dirname(fileURLToPath(import.meta.url));

// The board loads the Scoring tab lazily. Under the full suite's load a case can reach "How scoring works"
// before the chunk arrives, and settle() waits for timers, not imports. Loading it first takes it from the
// module cache, as a warm page would.
beforeAll(async () => {
  await import('./leaderboard/ScoringTab');
});

/** A case's DOM after a step, as the golden holds it. */
const golden = (id: string, step: string) => {
  const run = fromGoldens(goldens, id);
  if (!run) throw new Error(`no case ${id}`);
  const frame = run.frames.find((f) => f.step === step);
  if (!frame) throw new Error(`no step ${step} in ${id}`);
  return frame.dom;
};
const caseNamed = (id: string) => all.find((c) => c.id === id)!;

const TABLE = 'scored-cup finished: the table, a cell’s breakdown, the adjusted cell, metrics and fullscreen';
const LAND_UNKNOWN = 'land-cup before the coastline is known: the replay takes the sea for land, so that row has no breakdown';
const LAND_KNOWN = 'land-cup with the coastline in: the row at sea scores without the land bonus, and its card has only the distance';
const LAND_LIVE = 'land-live-cup in play with the coastline in: the bot’s post at sea scores without the land bonus, and its card has only the distance';
const MATCHED = 'matched-cup: the field strength reads the roster’s saved matches (player-c, matched by hand to nobody)';
const DEMO_BIG = 'the demo board (a dev build): demo-big’s overview, sixty players';
const REVEAL = 'past the draw time: the board draws the round itself from drand';
const ROUNDS = 'scored-cup finished: the rounds, their breakdowns and the verify link';
/** A breakdown's trigger, by the start of its label. */
const triggerOf = (label: string) => `aria-label="${label}`;

onTheTestSite([VERIFY]);
const recorder = goldenRecorder(import.meta.url, './__fixtures__/board-goldens.json', {
  ids: all.map((c) => c.id),
  format: RUNS,
  recordedWith: RECORDED_WITH_ROUTER,
});
equivalence(goldens, all, recorder);

describe.skipIf(recording())('the breakdowns (a row whose replayed total differs from its published points shows none)', () => {
  it('every scored-cup score has one but the row the host adjusted by hand, and that player’s season', () => {
    const dom = golden(TABLE, 'open');
    for (const p of ['player-a', 'player-b', 'player-c', 'player-d'])
      for (const r of [1, 2, 3]) expect(dom.includes(triggerOf(`${p} · R${r}`))).toBe(!(p === 'player-c' && r === 2));
    for (const p of ['player-a', 'player-b', 'player-d']) expect(dom).toContain(triggerOf(`${p} · season`));
    expect(dom).not.toContain(triggerOf('player-c · season'));
  });

  it('opens on a table cell, a season total and a round, each the engine’s replay', () => {
    expect(golden(TABLE, 'a cell’s card')).toContain('class="lb-bd-pop"');
    expect(golden('scored-cup finished: the overview’s scores and their breakdowns', 'a click pins it open')).toMatch(/aria-label="player-[a-d] · season"/);
    expect(golden(ROUNDS, 'a round score’s card')).toContain('aria-label="player-a · R2 · All roads"');
  });

  it('take the land check: before the coastline is known the sea counts as land, so the row at sea has none; once it’s in, it has one', () => {
    expect(golden(LAND_UNKNOWN, 'open')).not.toContain(triggerOf('player-b · R1'));
    expect(golden(LAND_UNKNOWN, 'open')).toContain(triggerOf('player-a · R1'));
    expect(golden(LAND_KNOWN, 'open the board')).toContain(triggerOf('player-b · R1'));
    expect(golden(LAND_KNOWN, 'player-b’s round at sea')).not.toContain('On land');
  });

  it('and so does the round in play: the live fold scores the post at sea without the land bonus, so its replay agrees and it has one', () => {
    expect(golden(LAND_LIVE, 'open the board')).toContain(triggerOf('player-b · Round 2: 4,130 points'));
    expect(golden(LAND_LIVE, 'player-b’s round in play, at sea')).not.toContain('On land');
  });
});

describe.skipIf(recording())('D24: the demo field’s name-like value is "dusk"', () => {
  it('in demo-fixtures.ts, the big field’s first extra name', () => {
    expect(readFileSync(join(SRC, 'demo-fixtures.ts'), 'utf8')).toContain("const EXTRA = [\n  'dusk', ");
  });

  it('in the golden, where the big field shows it', () => {
    expect(golden(DEMO_BIG, 'open')).toContain('"dusk"');
  });
});

describe.skipIf(recording())('stored keys: none of the page’s own (the inventory found none)', () => {
  it('leaves localStorage as it found it', () => {
    for (const c of all) expect(fromGoldens(goldens, c.id)?.storage, c.id).toEqual(c.seed ?? {});
  });
});

describe.skipIf(recording())('the field strength reads the roster’s saved matches when it runs', () => {
  it('player-c, matched by hand to nobody, is never looked up; the other three are', () => {
    const log = fromGoldens(goldens, MATCHED)?.log ?? [];
    expect(log.filter((l) => l.startsWith('fetchSubmissions'))).toEqual([
      'fetchSubmissions tracker:player-a',
      'fetchSubmissions tracker:player-b',
      'fetchSubmissions tracker:player-d',
    ]);
  });
});

describe.skipIf(recording())('the site’s client and fetch', () => {
  it('reads drand through siteFetch() for an upcoming draw’s reveal, never the global fetch', async () => {
    const run = grouped(await play(caseNamed(REVEAL), { channels: CHANNELS }));
    expect(run.frames[1].dom).toContain('Next round');
    expect(globalFetches).toBe(0);
  });
});

describe.skipIf(recording())('a machine under load: the cases wait for Web Crypto, however long it takes', () => {
  const REPUBLISH = 'spring-cup in play: the host republishes, and half a minute later the board shows it';
  const realTimeout = globalThis.setTimeout;

  it('records what the golden holds with every Web Crypto call 40 ms slower, as the full suite once made them', async () => {
    const subtle = globalThis.crypto.subtle as unknown as Record<string, (...args: unknown[]) => Promise<unknown>>;
    const spies = ['digest', 'importKey', 'sign'].map((name) => {
      const original = subtle[name].bind(subtle);
      return vi.spyOn(subtle, name).mockImplementation(async (...args: unknown[]) => {
        const out = await original(...args);
        await new Promise((r) => realTimeout(r, 40));
        return out;
      });
    });
    try {
      const run = grouped(await play(caseNamed(REPUBLISH), { channels: CHANNELS }));
      expect(spies.reduce((n, s) => n + s.mock.calls.length, 0)).toBeGreaterThan(0);
      expect(firstDifference(fromGoldens(goldens, REPUBLISH)!, run)).toBeNull();
    } finally {
      for (const s of spies) s.mockRestore();
    }
  }, 60_000);
});

describe.skipIf(recording())('the round links follow the analysisLinks flag', () => {
  it('open the classic pages with the flag off (the default)', () => {
    expect(golden(ROUNDS, 'open')).toMatch(/href="http:\/\/localhost:3000\/closest\/single\?/);
  });

  it('open /analysis/proximity with the flag on: the shell’s toolLinkOptions() reaches all three', async () => {
    setFlagOverride('analysisLinks', true);
    try {
      const dom = grouped(await play(caseNamed(ROUNDS), { channels: CHANNELS })).frames[1].dom;
      expect(dom).not.toContain('/closest/');
      expect(dom).toMatch(/href="http:\/\/localhost:3000\/analysis\/proximity\?/);
    } finally {
      setFlagOverride('analysisLinks', null);
    }
  });

  it('and so does a drawn round’s map link (buildTargetsMapUrl takes the flag as an option)', async () => {
    const mapLink = (dom: string) => dom.split('\n').find((l, i, all) => l.trim().startsWith('<a ') && all[i + 1]?.trim() === '"Map ↗"');
    expect(mapLink(golden(REVEAL, 'open'))).toMatch(/href="http:\/\/localhost:3000\/closest\/single\?/);
    setFlagOverride('analysisLinks', true);
    try {
      expect(mapLink(grouped(await play(caseNamed(REVEAL), { channels: CHANNELS })).frames[1].dom)).toMatch(
        /href="http:\/\/localhost:3000\/analysis\/proximity\?/,
      );
    } finally {
      setFlagOverride('analysisLinks', null);
    }
  });
});
