// The equivalence cases of the pieces two tools share (D59): PlayerCombobox, the public board's and
// the Games pages' searchable player picker, and TerritoryMap with fmtPct and fmtStrength, the World
// Cup's territory canvas and percentage formats, which the board's tabs use too.
// board.equivalence.test.tsx plays them; a case uses only props, DOM events and the Kit.
//
// jsdom has neither `scrollIntoView` nor a 2D canvas. A PlayerCombobox case gives every element a
// `scrollIntoView` that logs what it was asked to show; a TerritoryMap case gives every canvas a
// context that logs what is drawn on it (fillStyle and fillRect, numbers to 6 decimals), or none at
// all. Each case puts back what it replaced when it unmounts.
//
// All synthetic (D24): the player-a… names, a made-up Cyrillic one, public landmarks. The picker
// sorts with localeCompare: the labels are lowercase ASCII after romanizing, so the order is the same
// in any locale.
import type { JSX } from '@solidjs/web';
import { createSignal, flush, onCleanup } from 'solid-js';
import { $, $$, type Case, click, key, type Log, mousedown, typeInto } from './equiv.test-utils';

/** The components the cases play on (the Kit). */
// biome-ignore lint/suspicious/noExplicitAny: the components are taken as they are.
type C = (props: any) => JSX.Element;
export interface ComboKit {
  PlayerCombobox: C;
}
export interface TerritoryKit {
  TerritoryMap: C;
  fmtPct: (p: number, decimals?: number) => string;
  fmtStrength: (s: number) => string;
}

interface Option {
  key: string;
  label: string;
  hint?: string;
  aliases?: string[];
}

/** Five players, out of order: one with a seed hint, one with an alias, a Cyrillic one, one with a flag. */
const OPTIONS: Option[] = [
  { key: 'c', label: 'player-c', hint: '#3' },
  { key: 'a', label: 'player-a', aliases: ['Harbour Lights'] },
  { key: 'l', label: 'Лиса' },
  { key: 'f', label: 'player-f \u{1F1EB}\u{1F1F7}', hint: '(out)' },
  { key: 'b', label: 'player-b' },
];

const trigger = () => $('.lb-combo-trigger');
const search = () => $('.lb-combo-search');
const option = (text: string) => $$('.lb-combo-opt').find((e) => e.textContent?.includes(text)) ?? null;
/** A key on the search field, and whether the picker took it (preventDefault). */
const press = (log: Log, k: string) => log(`key ${k} ${key(search(), k) ? 'passed on' : 'taken'}`);
const hover = (e: Element | null) => {
  if (!e) throw new Error('no element to hover');
  e.dispatchEvent(new MouseEvent('mouseenter'));
};

/** Every element gets a scrollIntoView that logs; returns the undo. */
function logScrolls(log: Log): () => void {
  const proto = Element.prototype as unknown as Record<string, unknown>;
  const own = Object.getOwnPropertyDescriptor(proto, 'scrollIntoView');
  proto.scrollIntoView = function (this: Element, opts: unknown) {
    log(`scrollIntoView "${this.textContent}" ${JSON.stringify(opts)}`);
  };
  return () => {
    if (own) Object.defineProperty(proto, 'scrollIntoView', own);
    else delete proto.scrollIntoView;
  };
}

const num = (v: number) => v.toFixed(6);

/** Every canvas gets a 2D context that logs what is drawn (or none, `context: false`); returns the undo. */
function logCanvas(log: Log, context = true): () => void {
  const proto = HTMLCanvasElement.prototype;
  const getContext = proto.getContext;
  proto.getContext = function (this: HTMLCanvasElement, kind: string) {
    log(`getContext ${kind} on ${this.width}x${this.height}${context ? '' : ': none'}`);
    if (!context) return null;
    return {
      get fillStyle() {
        return '';
      },
      set fillStyle(v: string) {
        log(`fillStyle ${v}`);
      },
      fillRect: (x: number, y: number, w: number, h: number) => log(`fillRect ${[x, y, w, h].map(num).join(' ')}`),
    };
  } as never;
  return () => {
    proto.getContext = getContext;
  };
}

// Public landmarks.
const EIFFEL = { lat: 48.8584, lng: 2.2945 };
const COLOSSEUM = { lat: 41.8902, lng: 12.4922 };
const LIBERTY = { lat: 40.6892, lng: -74.0445 };
const OPERA = { lat: -33.8568, lng: 151.2153 };
const TOKYO = { lat: 35.6586, lng: 139.7454 };
const REDEEMER = { lat: -22.9519, lng: -43.2105 };
const SEEDS = [EIFFEL, COLOSSEUM, LIBERTY, OPERA, TOKYO, REDEEMER];
const COLOURS = ['#3b82f6', '#a855f7', '#22c55e', '#ef4444', 'rgba(249, 115, 22, 0.5)', 'hsl(190, 90%, 40%)'];

type Bounds = [number, number, number, number] | null;

/** PlayerCombobox's cases. */
export function comboboxCases(kit: ComboKit): Case[] {
  const { PlayerCombobox } = kit;

  /** A picker the case drives: its value follows onChange, as the board's tabs do. */
  const picker = (opts: {
    value?: string;
    options?: Option[];
    extra?: Record<string, unknown>;
  }): Pick<Case, 'view'> & {
    set: { value: (v: string) => void; options: (o: Option[]) => void };
  } => {
    const [value, setValue] = createSignal(opts.value ?? '');
    const [options, setOptions] = createSignal(opts.options ?? OPTIONS);
    return {
      set: { value: setValue, options: setOptions },
      view: (log) => {
        onCleanup(logScrolls(log));
        return (
          <div>
            <PlayerCombobox
              options={options()}
              value={value()}
              onChange={(k: string) => {
                log(`onChange ${k}`);
                setValue(k);
              }}
              {...opts.extra}
            />
            <p id="outside">elsewhere on the page</p>
          </div>
        );
      },
    };
  };

  const open = { name: 'the trigger clicked', act: () => click(trigger()) };
  const focused = { name: 'the search field has the focus', act: (log: Log) => log(`focus ${document.activeElement?.className ?? 'none'}`) };

  const combo: Case[] = [
    (() => {
      const p = picker({});
      return {
        id: 'PlayerCombobox: nothing picked, opened, a player clicked',
        view: p.view,
        steps: [open, focused, { name: 'player-b clicked', act: () => click(option('player-b')) }, open],
      };
    })(),
    (() => {
      const p = picker({ value: 'c', extra: { large: true, color: '#a855f7', ariaLabel: 'Left player' } });
      return {
        id: 'PlayerCombobox: picked, large and tinted: it opens on the pick, the trigger closes it',
        view: p.view,
        steps: [open, { name: 'the trigger clicked again', act: () => click(trigger()) }, open],
      };
    })(),
    (() => {
      const p = picker({ value: 'a' });
      return {
        id: 'PlayerCombobox: typing filters by name, alias and romanized name',
        view: p.view,
        steps: [
          open,
          { name: 'lisa typed', act: () => typeInto(search(), 'lisa') },
          { name: 'harbour typed (an alias)', act: () => typeInto(search(), 'harbour') },
          { name: 'PLAYER-B typed', act: () => typeInto(search(), 'PLAYER-B') },
          { name: 'player typed', act: () => typeInto(search(), 'player') },
          { name: 'zzz typed', act: () => typeInto(search(), 'zzz') },
          { name: 'spaces typed', act: () => typeInto(search(), '   ') },
          { name: 'emptied', act: () => typeInto(search(), '') },
          { name: 'Escape', act: (log) => press(log, 'Escape') },
          open,
        ],
      };
    })(),
    (() => {
      const p = picker({ value: 'b' });
      return {
        id: 'PlayerCombobox: the keyboard moves, picks and closes',
        view: p.view,
        steps: [
          open,
          { name: 'ArrowDown', act: (log) => press(log, 'ArrowDown') },
          { name: 'ArrowDown again', act: (log) => press(log, 'ArrowDown') },
          { name: 'ArrowDown past the end', act: (log) => press(log, 'ArrowDown') },
          { name: 'ArrowUp', act: (log) => press(log, 'ArrowUp') },
          { name: 'a letter and Tab', act: (log) => (press(log, 'a'), press(log, 'Tab')) },
          { name: 'Enter', act: (log) => press(log, 'Enter') },
          open,
          {
            name: 'ArrowUp to the top and past it',
            // five presses, each one starting from the row the last one shows: Solid flushed between them
            act: (log) =>
              [1, 2, 3, 4, 5].forEach(() => {
                press(log, 'ArrowUp');
                flush();
              }),
          },
          { name: 'zzz typed', act: () => typeInto(search(), 'zzz') },
          { name: 'ArrowDown on no rows', act: (log) => press(log, 'ArrowDown') },
          { name: 'Enter on no rows', act: (log) => press(log, 'Enter') },
          { name: 'ArrowUp on no rows', act: (log) => press(log, 'ArrowUp') },
          { name: 'Enter on no rows again', act: (log) => press(log, 'Enter') },
          { name: 'Escape', act: (log) => press(log, 'Escape') },
        ],
      };
    })(),
    (() => {
      const p = picker({ value: 'l' });
      return {
        id: 'PlayerCombobox: a mousedown outside closes it, one inside does not',
        view: p.view,
        steps: [
          open,
          { name: 'mousedown on the search field', act: () => mousedown(search()) },
          { name: 'mousedown on an option', act: () => mousedown(option('player-c')) },
          { name: 'mousedown on the trigger', act: () => mousedown(trigger()) },
          { name: 'mousedown elsewhere', act: () => mousedown($('#outside')) },
          { name: 'mousedown elsewhere, closed', act: () => mousedown($('#outside')) },
        ],
      };
    })(),
    (() => {
      const p = picker({});
      return {
        id: 'PlayerCombobox: hover moves the highlight, Enter picks it',
        view: p.view,
        steps: [
          open,
          { name: 'player-f hovered', act: () => hover(option('player-f')) },
          { name: 'ArrowUp from there', act: (log) => press(log, 'ArrowUp') },
          { name: 'player-a hovered', act: () => hover(option('player-a')) },
          { name: 'Enter', act: (log) => press(log, 'Enter') },
        ],
      };
    })(),
    (() => {
      const p = picker({ value: 'f' });
      return {
        id: 'PlayerCombobox: the options and the value change from outside',
        view: p.view,
        steps: [
          open,
          { name: 'ArrowDown', act: (log) => press(log, 'ArrowDown') },
          { name: 'the highlighted one leaves the list', act: () => void p.set.options(OPTIONS.filter((o) => o.key !== 'b' && o.key !== 'f')) },
          { name: 'Enter, the highlight past the end', act: (log) => press(log, 'Enter') },
          { name: 'Escape', act: (log) => press(log, 'Escape') },
          { name: 'a value set from outside', act: () => void p.set.value('l') },
          { name: 'a value not among the options', act: () => void p.set.value('nobody') },
          open,
          {
            name: 'options with an alias list that is empty',
            act: () =>
              void p.set.options([
                { key: 'x', label: 'player-x', aliases: [] },
                { key: 'y', label: 'player-y' },
              ]),
          },
          { name: 'x typed', act: () => typeInto(search(), 'x') },
        ],
      };
    })(),
    (() => {
      const p = picker({ options: [] });
      return {
        id: 'PlayerCombobox: no options',
        view: p.view,
        steps: [open, { name: 'Enter', act: (log) => press(log, 'Enter') }, { name: 'ArrowDown', act: (log) => press(log, 'ArrowDown') }],
      };
    })(),
  ];
  return combo;
}

/** TerritoryMap's cases, then fmtPct's and fmtStrength's. */
export function territoryCases(kit: TerritoryKit): Case[] {
  const { TerritoryMap, fmtPct, fmtStrength } = kit;

  /** A territory map the case drives through its accessors. */
  const territory = (opts: { seeds?: typeof SEEDS; colors?: string[] | null; bounds?: Bounds | 'none'; context?: boolean }) => {
    const [seeds, setSeeds] = createSignal(opts.seeds ?? SEEDS);
    const [colors, setColors] = createSignal<string[] | null>(opts.colors === undefined ? COLOURS : opts.colors);
    const [bounds, setBounds] = createSignal<Bounds>(opts.bounds === 'none' || opts.bounds === undefined ? null : opts.bounds);
    return {
      set: { seeds: setSeeds, colors: setColors, bounds: setBounds },
      view: (log: Log) => {
        onCleanup(logCanvas(log, opts.context ?? true));
        return opts.bounds === 'none' ? <TerritoryMap seeds={seeds} colors={colors} /> : <TerritoryMap seeds={seeds} colors={colors} bounds={bounds} />;
      },
    };
  };

  const maps: Case[] = [
    { id: 'TerritoryMap: the world, a colour per seed', view: territory({ bounds: 'none' }).view },
    { id: 'TerritoryMap: no colours yet', view: territory({ colors: null, bounds: 'none' }).view },
    { id: 'TerritoryMap: a bounds accessor that gives null draws the world', view: territory({}).view },
    (() => {
      const t = territory({ bounds: 'none' });
      return {
        id: 'TerritoryMap: more seeds than colours, more colours than seeds, none of either',
        view: t.view,
        steps: [
          { name: 'two colours', act: () => void t.set.colors(COLOURS.slice(0, 2)) },
          { name: 'two seeds', act: () => void (t.set.colors(COLOURS), t.set.seeds([OPERA, TOKYO])) },
          { name: 'no seeds', act: () => void t.set.seeds([]) },
          { name: 'no colours', act: () => void t.set.colors([]) },
          { name: 'colours gone', act: () => void t.set.colors(null) },
        ],
      };
    })(),
    {
      id: 'TerritoryMap: zoomed to bounds, a seed outside them',
      view: territory({ seeds: [EIFFEL, COLOSSEUM, LIBERTY], bounds: [2.2945, 41.8902, 12.4922, 48.8584] }).view,
    },
    (() => {
      const t = territory({ seeds: [EIFFEL, OPERA], bounds: [2.2945, 48.8584, 2.2945, 48.8584] });
      return {
        id: 'TerritoryMap: bounds of one point, a line, a tall box, and past the poles and the antimeridian',
        view: t.view,
        steps: [
          { name: 'a line of latitude', act: () => void t.set.bounds([-74.0445, 48.8584, 12.4922, 48.8584]) },
          { name: 'a tall box', act: () => void t.set.bounds([2, -60, 3, 60]) },
          // no width, and short: the longitude's padding (1°) sets the scale, as the latitude's does for a point
          { name: 'a short line of longitude', act: () => void t.set.bounds([2.2945, 48.8, 2.2945, 49]) },
          { name: 'past the poles and the antimeridian', act: () => void t.set.bounds([-185, -95, 185, 95]) },
          { name: 'null again', act: () => void t.set.bounds(null) },
        ],
      };
    })(),
    (() => {
      const t = territory({ colors: null });
      return {
        id: 'TerritoryMap: redraws when the seeds, the colours or the bounds change',
        view: t.view,
        steps: [
          { name: 'the colours arrive', act: () => void t.set.colors(COLOURS.slice(0, 3)) },
          { name: 'other seeds', act: () => void t.set.seeds([TOKYO, REDEEMER, OPERA]) },
          { name: 'bounds', act: () => void t.set.bounds([-45, -35, 152, 36]) },
          { name: 'new colours, the same values', act: () => void t.set.colors(COLOURS.slice(0, 3)) },
        ],
      };
    })(),
    { id: 'TerritoryMap: no 2D context draws nothing', view: territory({ context: false }).view },
  ];

  const PCTS = [-0.5, 0, 0.0001, 0.000999, 0.001, 0.01234, 0.1, 0.5, 0.66666, 0.99949, 0.9995, 1, 2, Number.NaN];
  const STRENGTHS = [0, 0.5, 0.12345, 0.12355, 0.99999, 1, -0.25, 1.5, Number.NaN];
  const formats: Case[] = [
    {
      id: 'fmtPct: the values and the decimals',
      view: () => (
        <ul>
          {PCTS.map((p) => (
            <li>{`${p} → ${fmtPct(p)} | ${fmtPct(p, 0)} | ${fmtPct(p, 2)} | ${fmtPct(p, 3)}`}</li>
          ))}
        </ul>
      ),
    },
    {
      id: 'fmtStrength: the values',
      view: () => (
        <ul>
          {STRENGTHS.map((s) => (
            <li>{`${s} → ${fmtStrength(s)}`}</li>
          ))}
        </ul>
      ),
    },
  ];

  return [...maps, ...formats];
}
