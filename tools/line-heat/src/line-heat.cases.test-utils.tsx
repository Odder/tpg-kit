// Line Heat's equivalence cases: line-heat.equivalence.test.tsx plays them on the page, so a case uses
// only DOM events, localStorage and the world (line-heat.world.test-utils.ts says what the page reads
// there).
//
// The data is synthetic (D24, D60): the package's presets (European Lines, rebuilt from its public
// board), three made-up host contexts in a synthetic host database (or in the v1 store alone), context
// files written by @tpg-kit/scoring's contextToYaml, a synthetic board, and canned runs.
//
// Each case writes its host data, then renders the page (its first step, so the page's first read
// finds the data, and the mount is empty); its steps click, type and choose, and wait until the page is quiet (`settle`:
// its re-run and repaint timers fired, the page still).
import type { JSX } from '@solidjs/web';
import { createSignal, Show } from 'solid-js';
import { $, $$, type Case, click, type Log, type Step, typeInto } from '../../../tooling/vitest/equiv.test-utils';
import { checkHostData, install, NOT_A_CONTEXT, type Setup, settle, world, yamlNoLines, yamlTwoGenerators } from './line-heat.world.test-utils';

/** The page the cases play on. */
export interface Kit {
  // biome-ignore lint/suspicious/noExplicitAny: the page is taken as it is.
  LineHeat: (props: any) => JSX.Element;
}

const STORE = 'tpg_lineheat';

// ─── steps ───

const button = (label: string) => {
  const b = $$('button').find((e) => e.textContent?.trim() === label);
  if (!b) throw new Error(`no button "${label}"`);
  return b;
};
/** The switch whose label is `label`. */
export const switchFor = (label: string) => {
  const l = $$('label').find((x) => x.textContent?.includes(label) && x.querySelector('[role="switch"]'));
  const s = l?.querySelector('[role="switch"]');
  if (!s) throw new Error(`no switch "${label}"`);
  return s;
};
const choose = (select: Element | null, value: string) => {
  if (!select) throw new Error(`no select for ${value}`);
  if (![...(select as HTMLSelectElement).options].some((o) => o.value === value)) throw new Error(`no option ${value}`);
  (select as HTMLSelectElement).value = value;
  select.dispatchEvent(new Event('change', { bubbles: true }));
};
/** Opens a file in the page's hidden file input. */
const openFile = (name: string, text: string) => {
  const input = $('input[type="file"]') as HTMLInputElement | null;
  if (!input) throw new Error('no file input');
  Object.defineProperty(input, 'files', { configurable: true, value: [new File([text], name, { type: 'application/yaml' })] });
  input.dispatchEvent(new Event('change', { bubbles: true }));
};

const quiet = (name: string, act: () => void): Step => ({
  name,
  act: async () => {
    act();
    await settle(name);
  },
});
/** The host data written, the page goes in; once it has read and run, the host data is checked. */
const open: Step = {
  name: 'open',
  act: async () => {
    await world().ready;
    shown();
    await settle('open');
    await checkHostData();
  },
};
let shown = () => {};
const press = (label: string) => quiet(`click "${label}"`, () => click(button(label)));
export const toggle = (label: string) => quiet(`the "${label}" switch`, () => click(switchFor(label)));
export const tpg = (id: string) => quiet(`the TPG ${id}`, () => choose($('select'), id));
const hover = (lat: number, lng: number) => quiet(`the cursor at ${lat}, ${lng}`, () => world().map.fire('mousemove', lat, lng));
const title: Step = { name: 'the title', act: (log) => log(`document.title ${document.title}`) };

export function pageCase(k: Kit, id: string, setup: Setup, steps: Step[], seed?: Record<string, string>): Case {
  return {
    id,
    seed,
    view: (log: Log) => {
      install(setup, log);
      const [ready, setReady] = createSignal(false);
      shown = () => setReady(true);
      return (
        <Show when={ready()}>
          <k.LineHeat />
        </Show>
      );
    },
    steps: [open, ...steps],
  };
}

export function cases(k: Kit): Case[] {
  return [
    pageCase(k, 'European Lines, the preset: a run, the cursor, each view, the sample and the real rounds', {}, [
      hover(47, 10),
      hover(34.5, -9.5),
      quiet('the cursor leaves the map', () => world().map.getCanvas().dispatchEvent(new MouseEvent('mouseleave'))),
      quiet('a tap', () => world().map.fire('click', 50, 20)),
      press('Line within'),
      press('10 km'),
      press('50 km'),
      press('Typical gap'),
      press('Line traffic'),
      quiet('the opacity at 80%', () => typeInto($('input[type="range"]'), '80')),
      toggle('One simulated round'),
      toggle('The real rounds'),
      toggle('One simulated round'),
      press('5k'),
      press('Run again'),
      title,
    ]),
    pageCase(k, "the host database: the contexts' line generators, read before the v1 store", { host: 'host-db' }, [
      tpg('ctx:ctx-a:gen-long'),
      toggle('The real rounds'),
      tpg('ctx:ctx-a:gen-short'),
      tpg('ctx:ctx-b:legacy'),
      toggle('The real rounds'),
      tpg('preset:european-lines'),
    ]),
    pageCase(k, "the v1 store, when there's no host database", { host: 'v1' }, [
      tpg('ctx:ctx-a:gen-short'),
      toggle('The real rounds'),
      tpg('ctx:ctx-b:legacy'),
    ]),
    pageCase(k, 'context files: two line generators, then none, then not a context, then the first again', { host: 'host-db' }, [
      quiet('open a context file with two line generators', () => openFile('lines.yaml', yamlTwoGenerators())),
      toggle('The real rounds'),
      tpg('ctx::gen-short'),
      quiet('open one with no line generator', () => openFile('points.yaml', yamlNoLines())),
      quiet('open a file that is not a context', () => openFile('other.yml', NOT_A_CONTEXT)),
      quiet('open the first again', () => openFile('lines.yaml', yamlTwoGenerators())),
    ]),
    pageCase(k, 'lines per round typed, out of range and in; a run stopped, then run again', { hold: true }, [
      quiet('type 25 lines', () => typeInto($('#lh-lines'), '25')),
      quiet('type 0 (ignored)', () => typeInto($('#lh-lines'), '0')),
      quiet('type 101 (ignored)', () => typeInto($('#lh-lines'), '101')),
      press('Stop'),
      press('Run again'),
      quiet('the run finishes', () => world().release()),
    ]),
    pageCase(k, 'a run that fails', { runFails: true }, [press('Run again')]),
    pageCase(k, 'the real rounds of a board for its server only', { board: 'denied' }, [toggle('The real rounds')]),
    pageCase(k, 'the real rounds of a board that is gone', { board: 'notFound' }, [toggle('The real rounds')]),
    pageCase(k, "the real rounds of a board that can't be reached", { board: 'error' }, [toggle('The real rounds')]),
    pageCase(k, 'stored settings: a context generator, 5k rounds, the within view at 50 km, 70%', { host: 'host-db' }, [], {
      [STORE]: JSON.stringify({ tpg: 'ctx:ctx-a:gen-short', rounds: 5000, metric: 'within', withinK: 5, opacity: 0.7 }),
    }),
    pageCase(k, 'stored settings: the gap view, a TPG that is gone, no host data', {}, [], {
      [STORE]: JSON.stringify({ tpg: 'ctx:gone:gen', rounds: 500, metric: 'gap' }),
    }),
    pageCase(k, 'stored settings that are not JSON', {}, [], { [STORE]: '{broken' }),
  ];
}
