// What the Data Lab shows while its reads are on their way. The golden can't say: over the world
// every read answers within the page's first turn, so its first frame is the page already loaded.
// Here a case holds answers back (the world's `hold`) and reads the page before them, between them
// and after: the one loading line where the verdict goes, what the rest of the page shows meanwhile,
// what stays while another game's rounds load (and what doesn't: its failure), the other land model
// on its way, and the simulation's progress, and which question its seasons are of.
//
// Set up as data-lab.equivalence.test.tsx is. The land's case comes first: the country maps are read
// once a file, so only the first page to ask can be made to wait for them. A land model built from
// them can be held too (`land`), and the simulation's two stages are counted as they start and end
// (`runs`), so a case can wait for a run the page called off. Neither changes when anything answers.
import { installSite } from '@tpg-kit/shell';
import { flush } from 'solid-js';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { $, $$, type Case, click, type Log, play, type Run, type Step } from '../../../tooling/vitest/equiv.test-utils';
import { install, pinLocale, release, type Setup, settle } from './data-lab.world.test-utils';
import { DataLab } from './DataLab';
import tool from './tool';

/** The land models held back while a case says so, and the simulation's stages under way. */
const land = vi.hoisted(() => ({ held: new Set<string>(), waiting: [] as (() => void)[] }));
const runs = vi.hoisted(() => ({ started: 0, ended: 0 }));
vi.mock('@tpg-kit/shell/api', async () => {
  const world = await import('./data-lab.world.test-utils');
  return { siteApi: () => ({ games: world.games }) };
});
vi.mock('@tpg-kit/shell/settings', async () => ({ formatDistance: (await import('./data-lab.world.test-utils')).formatDistance }));
vi.mock('@tpg-kit/map', () => import('./map-probe.test-utils'));
vi.mock('./continents', async (original) => {
  const real = await original<typeof import('./continents')>();
  return {
    ...real,
    loadContinentIndex: (model: Parameters<typeof real.loadContinentIndex>[0]) =>
      land.held.has(model) ? new Promise<void>((go) => land.waiting.push(go)).then(() => real.loadContinentIndex(model)) : real.loadContinentIndex(model),
  };
});
vi.mock('./simulate', async (original) => {
  const real = await original<typeof import('./simulate')>();
  const counted =
    <A extends unknown[], R>(stage: (...args: A) => Promise<R>) =>
    (...args: A) => {
      runs.started++;
      const answer = stage(...args);
      const ended = () => {
        runs.ended++;
      };
      answer.then(ended, ended);
      return answer;
    };
  return { ...real, buildLandPool: counted(real.buildLandPool), simulateUnderRule: counted(real.simulateUnderRule) };
});

const LOADING = 'Loading the rounds and the map they’re measured against…';
const FAILED = 'Could not reach the official TPG API. Try again in a moment.';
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

  it('shows the loading line, not the last game’s failure, while its rounds load', async () => {
    const run = await play(
      page(
        'game-1 failed, game-3 held',
        { worldTpg: true, fail: ['rounds/1'], hold: ['rounds/3'] },
        [quiet('open'), quiet('game-3 asked for', () => game('3')), quiet('game-3 in', () => release('rounds/3'))],
        BY_LAND,
      ),
    );
    expect(words(run, 'open')).toContain(`Verdict|${FAILED}`);
    expect(words(run, 'game-3 asked for')).toContain(`Verdict|${LOADING}`);
    expect(words(run, 'game-3 asked for')).not.toContain(FAILED);
    expect(words(run, 'game-3 in')).toContain('Verdict|0| rounds|Too little data');
  });
});

describe('the other land model', () => {
  it('stands the loading line there while it loads: the verdict isn’t measured against the last one meanwhile', async () => {
    const run = await play(
      page(
        'whole countries held',
        { worldTpg: true },
        [
          quiet('open'),
          quiet('whole countries asked for', () => {
            land.held.add('whole');
            press('Whole countries');
          }),
          quiet('whole countries in', () => {
            land.held.clear();
            for (const go of land.waiting.splice(0)) go();
          }),
        ],
        BY_LAND,
      ),
    );
    expect(words(run, 'open')).toContain('Verdict|31| rounds');
    expect(words(run, 'whole countries asked for')).toContain(`Verdict|${LOADING}`);
    expect(words(run, 'whole countries asked for')).not.toContain('Verdict|31| rounds');
    expect(words(run, 'whole countries in')).toContain('Verdict|31| rounds');
    expect(words(run, 'whole countries in')).not.toContain(LOADING);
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

  it('measures against no other question’s seasons while the new ones run, the same number of rounds on another land model', async () => {
    // The audit takes a simulation only of as many rounds as it measures, so a question with other
    // rounds can't use the last one's. On the other land model the rounds are the same 31.
    const run = await play(
      page('a finished simulation, then the other land model', { worldTpg: true }, [
        until('simulating', 'Simulating seasons'),
        quiet('split, simulated'),
        {
          name: 'whole countries, simulating',
          act: async () => {
            press('Whole countries');
            await until('', 'Sampling land').act(() => {});
          },
        },
        quiet('whole countries, simulated'),
      ]),
    );
    expect(words(run, 'split, simulated')).toContain('Verdict|31| rounds');
    expect(words(run, 'split, simulated')).toContain('100,000| simulated seasons');
    // The split model's seasons are done, but they're of another question: the plain land shares stand in.
    expect(words(run, 'whole countries, simulating')).toContain('Verdict|31| rounds');
    expect(words(run, 'whole countries, simulating')).toContain(PROGRESS);
    expect(words(run, 'whole countries, simulating')).not.toContain('simulated seasons');
    expect(words(run, 'whole countries, simulated')).toContain('100,000| simulated seasons');
  }, 180_000);

  it('shows the next run from its start in the flush it is asked, and the answer asked for last stands', async () => {
    /** The land sampling's share done, as the page shows it, or null. */
    const sampled = () => {
      const m = /Sampling land(\d+)%/.exec(document.body.textContent ?? '');
      return m ? Number(m[1]) : null;
    };
    const run = await play(
      page('called off while it samples the land', { worldTpg: true }, [
        {
          name: 'part of the land sampled',
          act: async (log) => {
            const end = performance.now() + 60_000;
            while (!((sampled() ?? 0) > 0)) {
              if (performance.now() > end) throw new Error('the land was never part sampled');
              await new Promise((r) => setTimeout(r, 1));
            }
            log(`sampled before ${sampled()}%`);
            // Another question, read in the very flush it is asked: its run hasn't said a word yet.
            press('S5');
            flush();
            log(`sampled after ${sampled()}%`);
          },
        },
        quiet('season 5'),
        {
          // The run called off goes on working until it next looks (its land sampled): every stage
          // that started has ended, and the page is quiet.
          name: 'every run ended',
          act: async () => {
            const end = performance.now() + 120_000;
            while (runs.ended < runs.started) {
              if (performance.now() > end) throw new Error('a run never ended');
              await new Promise((r) => setTimeout(r, 20));
            }
            await settle('every run ended');
          },
        },
      ]),
    );
    const [before, after] = run.log.filter((l) => l.startsWith('sampled '));
    expect(before).toMatch(/^sampled before [1-9]\d*%$/);
    expect(after).toBe('sampled after 0%');
    expect(words(run, 'season 5')).toContain('Verdict|9| rounds');
    expect(words(run, 'season 5')).toContain('100,000| simulated seasons');
    expect(words(run, 'every run ended')).toContain('Verdict|9| rounds');
    expect(words(run, 'every run ended')).toContain('100,000| simulated seasons');
    expect(words(run, 'every run ended')).not.toContain(PROGRESS);
  }, 240_000);
});
