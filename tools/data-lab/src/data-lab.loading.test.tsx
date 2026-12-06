// What the Data Lab shows while its reads are on their way. The golden can't say: over the world
// every read answers within the page's first turn, so its first frame is the page already loaded.
// Here a case holds answers back (the world's `hold`) and reads the page before them, between them
// and after: the one loading line where the verdict goes, what the rest of the page shows meanwhile,
// what stays while another game's rounds load, and the simulation's progress.
//
// Set up as data-lab.equivalence.test.tsx is. The land's case comes first: the country maps are read
// once a file, so only the first page to ask can be made to wait for them.
import { installSite } from '@tpg-kit/shell';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { $, $$, type Case, click, type Log, play, type Run, type Step } from '../../../tooling/vitest/equiv.test-utils';
import { install, pinLocale, release, type Setup, settle } from './data-lab.world.test-utils';
import { DataLab } from './DataLab';
import tool from './tool';

vi.mock('@tpg-kit/shell/api', async () => {
  const world = await import('./data-lab.world.test-utils');
  return { siteApi: () => ({ games: world.games }) };
});
vi.mock('@tpg-kit/shell/settings', async () => ({ formatDistance: (await import('./data-lab.world.test-utils')).formatDistance }));
vi.mock('@tpg-kit/map', () => import('./map-probe.test-utils'));

const LOADING = 'Loading the rounds and the map they’re measured against…';
const PROGRESS = 'Showing plain land shares until the rule-aware seasons finish.';
/** The plain land shares: no simulation. */
const BY_LAND = { tpg_labs_data_null_model: 'area' };

let unpin = () => {};
beforeAll(() => {
  unpin = pinLocale();
  vi.stubGlobal(
    'fetch',
    vi.fn(() => Promise.resolve(new Response('', { status: 503 }))),
  );
  installSite({
    name: "Cellery's TPG Tools",
    description: 'For the Data Lab tests.',
    home: '/labs/data',
    nav: [],
    tools: [tool],
    backend: { kind: 'worker', url: 'https://api.example.invalid', discordClientId: 'test-client-id' },
  });
});
afterAll(() => {
  unpin();
  vi.unstubAllGlobals();
});

/** A frame's words, in order. */
const words = (run: Run, name: string): string => {
  const frame = run.frames.find((f) => f.step === name);
  if (!frame) throw new Error(`no frame "${name}" (${run.frames.map((f) => f.step).join(', ')})`);
  return frame.dom
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.startsWith('"'))
    .map((l) => l.slice(1, -1))
    .join('|');
};
const dom = (run: Run, name: string): string => run.frames.find((f) => f.step === name)?.dom ?? '';

/** Does it, then waits until the page is quiet (a held answer isn't waited for). */
const quiet = (name: string, act: () => void = () => {}): Step => ({
  name,
  act: async () => {
    act();
    await settle(name);
  },
});
/** Does it and reads the page at once (the frame is taken after one flush). */
const now = (name: string, act: () => void): Step => ({ name, act });
/** Waits until the page says so, and reads it there. */
const until = (name: string, text: string): Step => ({
  name,
  act: async () => {
    const end = performance.now() + 60_000;
    while (!document.body.textContent?.includes(text)) {
      if (performance.now() > end) throw new Error(`the page never said: ${text}`);
      await new Promise((r) => setTimeout(r, 5));
    }
  },
});
const press = (label: string) => click($$('button').find((b) => b.textContent?.trim() === label) ?? null);
const game = (id: string) => {
  const select = $('select') as HTMLSelectElement;
  select.value = id;
  select.dispatchEvent(new Event('change', { bubbles: true }));
};

function page(id: string, setup: Setup, steps: Step[], seed?: Record<string, string>): Case {
  return {
    id,
    seed,
    view: (log: Log) => {
      install(setup, log);
      return <DataLab />;
    },
    steps,
  };
}

describe('the loading line', () => {
  it('stands where the verdict goes until the land is read, though the rounds are in; the map stays bare', async () => {
    const run = await play(
      page('the land held', { worldTpg: true, hold: ['land'] }, [quiet('the rounds are in'), quiet('the land is read', () => release('land'))], BY_LAND),
    );
    // the games and the rounds have answered: the picker and the seasons are there
    expect(words(run, 'the rounds are in')).toContain('game-1|game-2|game-3|Seasons');
    expect(words(run, 'the rounds are in')).toContain(`Verdict|${LOADING}`);
    expect(dom(run, 'the rounds are in')).not.toContain('data-probe="BatchedCircleLayer"');
    expect(words(run, 'the land is read')).not.toContain(LOADING);
    expect(words(run, 'the land is read')).toContain('Verdict|31| rounds|Something’s off');
    expect(dom(run, 'the land is read')).toContain('data-probe="BatchedCircleLayer"');
  });

  it('stands there until the rounds are in, the picker filling in when the games arrive', async () => {
    const run = await play(
      page(
        'the games and the rounds held',
        { worldTpg: true, hold: ['games', 'rounds/1'] },
        [quiet('nothing in'), quiet('the games', () => release('games')), quiet('the rounds', () => release('rounds/1'))],
        BY_LAND,
      ),
    );
    for (const frame of ['mount', 'nothing in']) {
      expect(words(run, frame)).toContain(`Verdict|${LOADING}`);
      expect(words(run, frame)).not.toContain('game-1');
      expect(words(run, frame)).not.toContain('Seasons');
      expect(dom(run, frame)).not.toContain('<option');
    }
    expect(words(run, 'the games')).toContain('The draw|Game|game-1|game-2|game-3|Where continents end');
    expect(words(run, 'the games')).toContain(`Verdict|${LOADING}`);
    expect(words(run, 'the rounds')).not.toContain(LOADING);
    expect(words(run, 'the rounds')).toContain('Verdict|31| rounds|Something’s off');
    expect(run.log.slice(0, 2)).toEqual(['GET games', 'GET rounds/1']);
  });
});

describe('another game', () => {
  it('keeps the last game’s verdict while its rounds load; the seasons start over and the choice is stored at once', async () => {
    const run = await play(
      page(
        'game-3 held',
        { worldTpg: true, hold: ['rounds/3'] },
        [
          quiet('open'),
          quiet('season 5', () => press('S5')),
          quiet('game-3 asked for', () => game('3')),
          { name: 'stored', act: (log) => log(`stored game ${localStorage.getItem('tpg_labs_data_game')}`) },
          quiet('game-3 in', () => release('rounds/3')),
        ],
        BY_LAND,
      ),
    );
    // season 5: eleven rounds, one on water and one still in play
    expect(words(run, 'season 5')).toContain('Verdict|9| rounds');
    expect(words(run, 'season 5')).toContain('|clear|');
    // game-1's rounds are still what the page has: all of them again, as the seasons started over
    expect(words(run, 'game-3 asked for')).toContain('Verdict|31| rounds|Something’s off');
    expect(words(run, 'game-3 asked for')).not.toContain('|clear|');
    expect(words(run, 'game-3 asked for')).not.toContain(LOADING);
    expect(run.log).toContain('stored game 3');
    expect(words(run, 'game-3 in')).toContain('Verdict|0| rounds|Too little data');
    expect(words(run, 'game-3 in')).not.toContain('Seasons');
  });
});

describe('the simulation', () => {
  it('shows its progress beside the plain land shares, and the progress goes with what it was simulating', async () => {
    const run = await play(
      page('a simulation called off', { worldTpg: true }, [
        until('simulating', 'Simulating seasons'),
        // game-3 has one round, still in play: nothing to simulate
        quiet('game-3', () => game('3')),
        quiet('game-1 again', () => game('1')),
      ]),
    );
    expect(words(run, 'simulating')).toContain('Simulating seasons');
    expect(words(run, 'simulating')).toContain(PROGRESS);
    // a verdict is there meanwhile, from the plain land shares
    expect(words(run, 'simulating')).toContain('Verdict|31| rounds');
    expect(words(run, 'simulating')).not.toContain('simulated seasons');
    expect(words(run, 'game-3')).toContain('Verdict|0| rounds|Too little data');
    expect(words(run, 'game-3')).not.toContain(PROGRESS);
    expect(words(run, 'game-1 again')).toContain('100,000| simulated seasons');
    expect(words(run, 'game-1 again')).not.toContain(PROGRESS);
  }, 120_000);

  it('goes at once when the null model is no longer the rule', async () => {
    const run = await play(
      page('the rule left', { worldTpg: true }, [
        until('simulating', 'Simulating seasons'),
        now('even over land', () => press('Even over land')),
        quiet('settled'),
      ]),
    );
    expect(words(run, 'simulating')).toContain(PROGRESS);
    expect(words(run, 'even over land')).not.toContain(PROGRESS);
    expect(words(run, 'even over land')).toContain('Verdict|31| rounds');
    expect(words(run, 'settled')).not.toContain('simulated seasons');
  }, 120_000);
});
