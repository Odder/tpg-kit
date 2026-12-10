// What Line Heat does that its golden can't show, played on the page as line-heat.equivalence.test.tsx
// plays its cases (the same world, probe and mocks):
// - with the real rounds on, another TPG's rounds are not shown as this one's while its own load (the
//   board answers at once in the cases, so no frame of theirs falls between the two);
// - the cursor probe takes its listeners off the map when the page goes.
import { installSite } from '@tpg-kit/shell';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { type Log, play, type Step } from '../../../tooling/vitest/equiv.test-utils';
import { pageCase, switchFor, toggle, tpg } from './line-heat.cases.test-utils';
import { pinLocale, settle, stepClock, world } from './line-heat.world.test-utils';
import { LineHeat } from './LineHeat';
import tool from './tool';

/** The board's answer, held while a test says so. */
const board = vi.hoisted(() => ({ held: false, waiting: [] as (() => void)[] }));
vi.mock('@tpg-kit/shell/api', async () => {
  const w = await import('./line-heat.world.test-utils');
  const loadSnapshot = async (slug: string) => {
    if (board.held) await new Promise<void>((done) => board.waiting.push(done));
    return w.loadSnapshot(slug);
  };
  return { siteApi: () => ({ leaderboards: { loadSnapshot } }) };
});
vi.mock('./client', async () => ({ runLineHeat: (await import('./line-heat.world.test-utils')).runLineHeat }));
vi.mock('@tpg-kit/map', () => import('./map-probe.test-utils'));

let undo: (() => void)[] = [];
beforeAll(() => {
  undo = [pinLocale(), stepClock()];
  installSite({
    name: "Cellery's TPG Tools",
    description: 'For the Line Heat tests.',
    home: '/analysis/lines',
    nav: [],
    tools: [tool],
    backend: { kind: 'worker', url: 'https://api.example.invalid', discordClientId: 'test-client-id' },
  });
});
afterAll(() => {
  for (const u of undo) u();
});

/** The real rounds' switch: its line under the label, or none. */
const realLine = (name: string): Step => ({
  name,
  act: (log: Log) => {
    const label = switchFor('The real rounds').closest('label');
    const line = (label?.textContent ?? '').replace('The real rounds', '').replace(/\s+/g, ' ').trim();
    log(`real rounds, ${name}: ${line || 'nothing'}`);
  },
});
const lines = (log: string[]) => log.filter((l) => l.startsWith('real rounds, ')).map((l) => l.slice('real rounds, '.length));

describe('Line Heat', () => {
  it('shows no other TPG’s real rounds while this one’s load', async () => {
    const STORE = { tpg_lineheat: JSON.stringify({ tpg: 'ctx:ctx-a:gen-short' }) };
    const { log } = await play(
      pageCase(
        { LineHeat },
        'the real rounds, from a context to the preset',
        { host: 'host-db' },
        [
          toggle('The real rounds'),
          realLine('the context'),
          { name: 'the board held', act: () => void (board.held = true) },
          tpg('preset:european-lines'),
          realLine('the preset, its board on its way'),
          {
            name: 'the board answers',
            act: async () => {
              board.held = false;
              for (const done of board.waiting.splice(0)) done();
              await settle('the board answers');
            },
          },
          realLine('the preset'),
        ],
        STORE,
      ),
    );
    const [context, waiting, preset] = lines(log);
    expect(context).toMatch(/^the context: \S/);
    expect(waiting).toBe('the preset, its board on its way: nothing');
    expect(preset).toMatch(/^the preset: \d+ rounds, \d+ lines$/);
    expect(preset.slice('the preset: '.length)).not.toBe(context.slice('the context: '.length));
  });

  it('takes the cursor probe’s listeners off the map when the page goes', async () => {
    await play(pageCase({ LineHeat }, 'open and go', {}, []));
    const map = world().map;
    expect({ mousemove: map.handlers.get('mousemove')?.length ?? 0, click: map.handlers.get('click')?.length ?? 0 }).toEqual({ mousemove: 0, click: 0 });
  });
});
