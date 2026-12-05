// The Data Lab's equivalence cases: data-lab.equivalence.test.tsx plays them on the page, so a case
// uses only DOM events, localStorage and the world (data-lab.world.test-utils.ts says what the page
// reads there).
//
// The data is synthetic (D24, D60): the mock's three official games, and for game-1 either the
// mock's own four rounds or a synthetic World TPG of 34 (the world's WORLD_TPG, from a seeded
// generator). The page's own random draws are seeded already (its land pool, its simulated seasons
// and the audit's resamples have fixed seeds), so a run is the same every time; the simulation runs
// in full (100 000 seasons), where the null model is "Land + the rule".
//
// Each case renders the page over a fresh world; its steps click and choose, and wait until the
// page is quiet (`settle`: no request out, no simulation running, the page still).
import type { JSX } from '@solidjs/web';
import { $, $$, type Case, click, type Log, type Step } from '../../../tooling/vitest/equiv.test-utils';
import { install, type Setup, settle } from './data-lab.world.test-utils';

/** The page the cases play on. */
export interface Kit {
  // biome-ignore lint/suspicious/noExplicitAny: the page is taken as it is.
  DataLab: (props: any) => JSX.Element;
}

const KEYS = { continentModel: 'tpg_labs_data_continent_model', nullModel: 'tpg_labs_data_null_model', game: 'tpg_labs_data_game' };
/** The plain land shares: no simulation, so a case that isn't about it is quick. */
const BY_LAND = { [KEYS.nullModel]: 'area' };

// ─── steps ───

const button = (label: string, n = 0) => {
  const b = $$('button').filter((e) => e.textContent?.trim() === label)[n];
  if (!b) throw new Error(`no button "${label}" #${n}`);
  return b;
};
const buttonStarting = (label: string) => {
  const b = $$('button').find((e) => e.textContent?.trim().startsWith(label));
  if (!b) throw new Error(`no button starting "${label}"`);
  return b;
};
const choose = (select: Element | null, value: string) => {
  if (!select) throw new Error(`no select for ${value}`);
  (select as HTMLSelectElement).value = value;
  select.dispatchEvent(new Event('change', { bubbles: true }));
};

const quiet = (name: string, act: () => void): Step => ({
  name,
  act: async () => {
    act();
    await settle(name);
  },
});
const open = quiet('open', () => {});
const press = (label: string, n = 0) => quiet(`click "${label}"${n ? ` #${n}` : ''}`, () => click(button(label, n)));
const layer = (id: string) => quiet(`the ${id} layer`, () => click($(`[data-probe-layer="${id}"]`)));
const continent = (name: string) =>
  quiet(`the ${name} row`, () =>
    click($$('button').find((b) => b.className.includes('text-left') && b.querySelector('span.truncate')?.textContent === name) ?? null),
  );
const sheet = (name: string) => quiet(name, () => click($$('button').find((b) => b.className.includes('pt-2 pb-2')) ?? null));
const game = (id: string) => quiet(`game ${id}`, () => choose($('select'), id));

function pageCase(k: Kit, id: string, setup: Setup, steps: Step[], opts: { seed?: Record<string, string>; viewport?: 'desktop' | 'phone' } = {}): Case {
  return {
    id,
    viewport: opts.viewport,
    seed: opts.seed,
    view: (log: Log) => {
      install(setup, log);
      return <k.DataLab />;
    },
    steps: [open, ...steps],
  };
}

export function cases(k: Kit): Case[] {
  const world = { worldTpg: true };
  return [
    pageCase(k, 'World TPG, all seasons, against land and the rule: the simulation, then the verdict', world, [
      press('How this is calculated'),
      quiet('Escape closes it', () => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))),
      { name: 'the title', act: (log) => log(`document.title ${document.title}`) },
    ]),
    pageCase(
      k,
      'the null models and the continent models, by land',
      world,
      [press('Where people live'), press('Whole countries'), press('Even over land'), press('Split at the Urals')],
      { seed: BY_LAND },
    ),
    pageCase(
      k,
      'the seasons: S5 alone (the median rule), S3 and S4 together, then clear, then All',
      world,
      [press('S5'), press('S3'), press('S4'), press('S5'), press('clear'), press('S4'), press('All')],
      { seed: BY_LAND },
    ),
    pageCase(
      k,
      'a continent focused, the order and the tint, a round clicked and closed, the setup folded',
      world,
      [
        continent('Europe'),
        layer('order'),
        layer('tint'),
        quiet('a round on the map', () => click($('[data-probe-point]'))),
        quiet('close it', () => click($('button[title="Close"]'))),
        continent('Asia'),
        press('Showing Asia only — clear'),
        continent('Africa'),
        continent('Africa'),
        layer('targets'),
        layer('order'),
        quiet('fold the setup', () => click($$('span').find((s) => s.textContent === 'The draw')?.parentElement ?? null)),
        quiet('unfold it', () => click($('button[title="Change the game, seasons and what counts as fair"]'))),
      ],
      { seed: BY_LAND },
    ),
    pageCase(k, "the mock's World TPG as it is: four rounds, too few for a verdict", {}, []),
    pageCase(k, 'the other games: game-2 has no rounds, game-3 one still in play, then back', world, [game('2'), game('3'), game('1')], { seed: BY_LAND }),
    pageCase(k, 'stored choices: whole countries, where people live, game-3', world, [], {
      seed: { [KEYS.continentModel]: 'whole', [KEYS.nullModel]: 'population', [KEYS.game]: '3' },
    }),
    pageCase(k, 'stored choices that make no sense fall back', world, [], {
      seed: { [KEYS.continentModel]: 'nonsense', [KEYS.nullModel]: 'nonsense', [KEYS.game]: 'abc' },
    }),
    pageCase(k, "the games list can't be fetched, nor game-1's rounds", { worldTpg: true, fail: ['games', 'rounds/1'] }, []),
    pageCase(
      k,
      "two rounds' submissions can't be fetched: their radius unknown",
      { worldTpg: true, fail: ['submissions/game/1/round/26', 'submissions/game/1/round/30'] },
      [press('S5')],
      {
        seed: BY_LAND,
      },
    ),
    pageCase(
      k,
      'on a phone: the verdict bar, the sheet and the setup',
      world,
      [
        quiet('fold the setup', () => click($$('span').find((s) => s.textContent === 'The draw')?.parentElement ?? null)),
        sheet('open the sheet'),
        sheet('close it'),
        sheet('open it again'),
        quiet('unfold the setup (the sheet closes)', () => click(buttonStarting('game-1'))),
      ],
      { seed: BY_LAND, viewport: 'phone' },
    ),
  ];
}
