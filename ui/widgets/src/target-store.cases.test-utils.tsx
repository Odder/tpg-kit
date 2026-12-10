// The equivalence cases of createTargetStore, a page's target store (D47), which
// target-store.equivalence.test.tsx plays: a case uses only the store's own API, localStorage and
// the Kit.
//
// What a case pins: every key the store reads and writes (`<prefix>_targets`, `<prefix>_target_mode`,
// `<prefix>_target_prov`) and the stored format, the legacy keys it migrates from (`tpg_target_coords`
// and `tpg_closest_line_end` for tpg_closest, `tpg_targets` for tpg_midpoint, the old
// `tpg_closest_target_mode`), and the provenance. A probe renders the store's state (its targets, the
// mode and radius, the provenance, validTargets and firstTargetCoord), so the frames show what a page
// sees; every step logs localStorage once the store's queued saves have run, and its console.warn
// lines (the error's name, never an engine's message). The ids are deterministic: `crypto.randomUUID`
// counts (`uuid-1`, `uuid-2` …) while a case runs, and each case puts back what it replaced.
//
// The store takes a storage, and the Kit gives it one that forwards to localStorage, as the shell's
// does. All synthetic (D24): public landmarks, made-up rounds.
import { onCleanup } from 'solid-js';
import type { Case, Log, Step } from './equiv.test-utils';
import type { createTargetStore } from './index';

/** The store as the Kit makes it, over localStorage. */
export type Store = ReturnType<typeof createTargetStore>;
export interface Kit {
  createTargetStore: (prefix: string) => Store;
}

// Public landmarks.
const EIFFEL = '48.8584, 2.2945';
const COLOSSEUM = '41.8902, 12.4922';
const LIBERTY = '40.6892, -74.0445';
const OPERA = '-33.8568, 151.2153';

const API_ROUND = { kind: 'api', gameId: 7, gameName: 'Example TPG', season: 2, round: 4, live: true, follow: true, sig: 'sig-a' } as const;
const BOARD_ROUND = { kind: 'board', slug: 'example-board', title: 'Example board', index: 3, roundName: 'Harbours', live: false, sig: 'sig-b' } as const;

const tick = () => new Promise<void>((r) => setTimeout(r, 0));

/** localStorage, keys sorted. */
function storageNow(): string {
  const out: Record<string, string> = {};
  const keys: string[] = [];
  for (let i = 0; i < localStorage.length; i++) keys.push(localStorage.key(i) as string);
  for (const k of keys.sort()) out[k] = localStorage.getItem(k) as string;
  return JSON.stringify(out);
}

const describeArg = (a: unknown) => (a instanceof Error ? (a.name === 'SyntaxError' ? a.name : `${a.name}: ${a.message}`) : String(a));

/** Counting ids while the case runs; returns the undo. */
function countIds(): () => void {
  let n = 0;
  const c = globalThis.crypto as unknown as Record<string, unknown>;
  const own = Object.getOwnPropertyDescriptor(c, 'randomUUID');
  Object.defineProperty(c, 'randomUUID', { configurable: true, writable: true, value: () => `uuid-${++n}` });
  return () => {
    if (own) Object.defineProperty(c, 'randomUUID', own);
    else delete c.randomUUID;
  };
}

/** console.warn into the case's log while it runs; returns the undo. */
function logWarnings(log: Log): () => void {
  const warn = console.warn;
  console.warn = (...args: unknown[]) => log(`warn ${args.map(describeArg).join(' ')}`);
  return () => {
    console.warn = warn;
  };
}

/** localStorage refuses writes while it's on (a full quota); returns the undo. */
function refuseWrites(): () => void {
  const setItem = Storage.prototype.setItem;
  Storage.prototype.setItem = () => {
    throw new Error('the storage is full');
  };
  return () => {
    Storage.prototype.setItem = setItem;
  };
}

function Probe(props: { s: Store }) {
  return (
    <div>
      <pre id="targets">{JSON.stringify(props.s.targets)}</pre>
      <p id="mode">
        {props.s.targetMode()} {String(props.s.circleRadius())}
      </p>
      <p id="prov">{JSON.stringify(props.s.provenance())}</p>
      <p id="valid">
        {props.s
          .validTargets()
          .map((t) => t.id)
          .join(',')}
      </p>
      <p id="first">{JSON.stringify(props.s.firstTargetCoord())}</p>
    </div>
  );
}

interface StoreCase {
  name: string;
  prefix: string;
  seed?: Record<string, string>;
  /** localStorage refuses writes from the mount on. */
  full?: boolean;
  steps: [name: string, act: (s: Store, log: Log) => void][];
}

/** A store case as a harness Case: the store made at mount, each step logging the storage after it. */
function storeCase(kit: Kit, c: StoreCase): Case {
  let s!: Store;
  let undoIds: () => void = () => {};
  const steps: Step[] = c.steps.map(([name, act]) => ({
    name,
    act: async (log) => {
      act(s, log);
      await tick();
      log(`${name}: ${storageNow()}`);
    },
  }));
  return {
    id: `createTargetStore: ${c.name}`,
    seed: c.seed,
    before: () => {
      undoIds = countIds();
    },
    view: (log) => {
      const undoWarn = logWarnings(log);
      const undoFull = c.full ? refuseWrites() : () => {};
      s = kit.createTargetStore(c.prefix);
      onCleanup(() => {
        undoFull();
        undoWarn();
        undoIds();
      });
      return <Probe s={s} />;
    },
    steps,
  };
}

const first = (s: Store) => s.targets[0].id;
const second = (s: Store) => s.targets[1].id;

export function cases(kit: Kit): Case[] {
  const all: StoreCase[] = [
    {
      name: 'a fresh store, nothing saved',
      prefix: 'tpg_closest',
      steps: [
        ['its API', (s, log) => log(`keys ${Object.keys(s).join(',')}`)],
        ['loadTargets', (s) => s.loadTargets()],
        ['loadTargetModeSettings', (s) => s.loadTargetModeSettings()],
      ],
    },
    {
      name: 'editing the targets saves them under <prefix>_targets',
      prefix: 'tpg_midpoint',
      steps: [
        ['a coordinate typed', (s) => s.updateTargetInput(first(s), EIFFEL)],
        ['addTarget', (s) => s.addTarget()],
        ['junk typed in the second', (s) => s.updateTargetInput(second(s), 'not a coordinate')],
        ['a line end typed in the first', (s) => s.updateTargetLineEnd(first(s), COLOSSEUM)],
        ['the second picked on the map', (s) => s.setTargetCoord(second(s), { lat: 40.689247, lng: -74.044502 })],
        ['its line end picked on the map', (s) => s.setTargetLineEndCoord(second(s), { lat: -33.856784, lng: 151.215297 })],
        ['an id it does not have', (s) => s.updateTargetInput('uuid-99', OPERA)],
        ['removeTarget, the first', (s) => s.removeTarget(first(s))],
        ['removeTarget, the last one left', (s) => s.removeTarget(first(s))],
        ['a line end typed as junk', (s) => s.updateTargetLineEnd(first(s), 'nowhere')],
      ],
    },
    {
      name: 'bulkImportTargets, clearTargets, setTargets and saveTargets',
      prefix: 'tpg_hash',
      steps: [
        [
          'bulkImportTargets',
          (s) =>
            s.bulkImportTargets([
              { input: EIFFEL, lineEndInput: COLOSSEUM },
              { input: 'junk', lineEndInput: '' },
              { input: LIBERTY, lineEndInput: 'also junk' },
            ]),
        ],
        ['the provenance set', (s) => s.setProvenance(API_ROUND)],
        ['clearTargets', (s) => s.clearTargets()],
        [
          'setTargets alone saves nothing',
          (s) => s.setTargets(() => [{ id: 'set-1', input: OPERA, coord: { lat: -33.8568, lng: 151.2153 }, lineEndInput: '', lineEnd: null }]),
        ],
        ['saveTargets', (s) => s.saveTargets()],
        ['bulkImportTargets, none', (s) => s.bulkImportTargets([])],
      ],
    },
    {
      name: 'the mode and the radius save under <prefix>_target_mode',
      prefix: 'tpg_labs_analysis',
      steps: [
        ['setTargetMode alone saves nothing', (s) => s.setTargetMode('circle')],
        ['setCircleRadius alone saves nothing', (s) => s.setCircleRadius(120)],
        ['saveTargetModeSettings', (s) => s.saveTargetModeSettings()],
        [
          'a line',
          (s) => {
            s.setTargetMode('line');
            s.saveTargetModeSettings();
          },
        ],
      ],
    },
    {
      name: 'the provenance saves under <prefix>_target_prov and goes with clearTargets',
      prefix: 'tpg_closest',
      steps: [
        ['a game round', (s) => s.setProvenance(API_ROUND)],
        ['a board round', (s) => s.setProvenance(BOARD_ROUND)],
        ['null', (s) => s.setProvenance(null)],
        ['a game round again', (s) => s.setProvenance(API_ROUND)],
        ['an edit keeps it', (s) => s.updateTargetInput(first(s), EIFFEL)],
        ['clearTargets', (s) => s.clearTargets()],
      ],
    },
    {
      name: 'restoring saved targets, mode and provenance',
      prefix: 'tpg_closest',
      seed: {
        tpg_closest_targets: JSON.stringify([
          { id: 'saved-1', input: EIFFEL, lineEndInput: COLOSSEUM },
          { input: LIBERTY },
          { id: 'saved-3' },
          { id: '', input: 'junk', lineEndInput: OPERA },
        ]),
        tpg_closest_target_mode: JSON.stringify({ mode: 'circle', circleRadius: 250 }),
        tpg_closest_target_prov: JSON.stringify(BOARD_ROUND),
        tpg_target_coords: OPERA,
      },
      steps: [
        ['loadTargets', (s) => s.loadTargets()],
        ['loadTargetModeSettings', (s) => s.loadTargetModeSettings()],
        ['an edit saves the restored ids', (s) => s.updateTargetInput('saved-3', OPERA)],
      ],
    },
    {
      name: 'tpg_closest migrates tpg_target_coords and tpg_closest_line_end',
      prefix: 'tpg_closest',
      seed: { tpg_target_coords: EIFFEL, tpg_closest_line_end: COLOSSEUM },
      steps: [['loadTargets', (s) => s.loadTargets()]],
    },
    {
      name: 'tpg_closest migrates tpg_target_coords alone, junk and all',
      prefix: 'tpg_closest',
      seed: { tpg_target_coords: 'somewhere' },
      steps: [['loadTargets', (s) => s.loadTargets()]],
    },
    {
      name: 'a saved empty list falls through to the legacy keys',
      prefix: 'tpg_closest',
      seed: { tpg_closest_targets: '[]', tpg_target_coords: LIBERTY },
      steps: [['loadTargets', (s) => s.loadTargets()]],
    },
    {
      name: 'a saved list that is not a list falls through to the legacy keys',
      prefix: 'tpg_midpoint',
      seed: { tpg_midpoint_targets: JSON.stringify({ id: 'x', input: EIFFEL }), tpg_targets: JSON.stringify([{ id: 'shared-1', input: OPERA }]) },
      steps: [['loadTargets', (s) => s.loadTargets()]],
    },
    {
      name: 'tpg_midpoint migrates the shared tpg_targets, line ends dropped',
      prefix: 'tpg_midpoint',
      seed: {
        tpg_targets: JSON.stringify([{ id: 'shared-1', input: EIFFEL, lineEndInput: COLOSSEUM }, { input: LIBERTY }, { id: 'shared-3' }]),
        tpg_target_coords: OPERA,
      },
      steps: [['loadTargets', (s) => s.loadTargets()]],
    },
    {
      name: 'tpg_midpoint ignores an empty or unlisted tpg_targets',
      prefix: 'tpg_midpoint',
      seed: { tpg_targets: '[]' },
      steps: [
        ['loadTargets, an empty list', (s) => s.loadTargets()],
        [
          'loadTargets, not a list',
          (s) => {
            localStorage.setItem('tpg_targets', JSON.stringify({ input: EIFFEL }));
            s.loadTargets();
          },
        ],
        [
          'loadTargets, unreadable',
          (s) => {
            localStorage.setItem('tpg_targets', '[not json');
            s.loadTargets();
          },
        ],
      ],
    },
    {
      name: 'other prefixes read no legacy key',
      prefix: 'tpg_hash',
      seed: {
        tpg_target_coords: EIFFEL,
        tpg_closest_line_end: COLOSSEUM,
        tpg_targets: JSON.stringify([{ id: 'shared-1', input: LIBERTY }]),
        tpg_closest_target_mode: JSON.stringify({ mode: 'line', circleRadius: 80 }),
      },
      steps: [
        ['loadTargets', (s) => s.loadTargets()],
        ['loadTargetModeSettings', (s) => s.loadTargetModeSettings()],
      ],
    },
    {
      name: 'tpg_midpoint reads neither closest legacy key',
      prefix: 'tpg_midpoint',
      seed: { tpg_target_coords: EIFFEL, tpg_closest_line_end: COLOSSEUM, tpg_closest_target_mode: JSON.stringify({ mode: 'circle', circleRadius: 90 }) },
      steps: [
        ['loadTargets', (s) => s.loadTargets()],
        ['loadTargetModeSettings', (s) => s.loadTargetModeSettings()],
      ],
    },
    {
      name: 'tpg_closest does not read the shared tpg_targets',
      prefix: 'tpg_closest',
      seed: { tpg_targets: JSON.stringify([{ id: 'shared-1', input: LIBERTY }]) },
      steps: [['loadTargets', (s) => s.loadTargets()]],
    },
    {
      name: 'mode settings it takes and the ones it does not',
      prefix: 'tpg_labs_analysis',
      seed: { tpg_labs_analysis_target_mode: JSON.stringify({ mode: 'square', circleRadius: -5 }) },
      steps: [
        ['an unknown mode, a negative radius', (s) => s.loadTargetModeSettings()],
        [
          'a line, no radius',
          (s) => {
            localStorage.setItem('tpg_labs_analysis_target_mode', JSON.stringify({ mode: 'line' }));
            s.loadTargetModeSettings();
          },
        ],
        [
          'a zero radius',
          (s) => {
            localStorage.setItem('tpg_labs_analysis_target_mode', JSON.stringify({ mode: 'point', circleRadius: 0 }));
            s.loadTargetModeSettings();
          },
        ],
        [
          'a radius as text',
          (s) => {
            localStorage.setItem('tpg_labs_analysis_target_mode', JSON.stringify({ mode: 'circle', circleRadius: '300' }));
            s.loadTargetModeSettings();
          },
        ],
        [
          'a fractional radius',
          (s) => {
            localStorage.setItem('tpg_labs_analysis_target_mode', JSON.stringify({ circleRadius: 75.5 }));
            s.loadTargetModeSettings();
          },
        ],
        [
          'unreadable',
          (s) => {
            localStorage.setItem('tpg_labs_analysis_target_mode', '{nope');
            s.loadTargetModeSettings();
          },
        ],
        [
          'an empty string',
          (s) => {
            localStorage.setItem('tpg_labs_analysis_target_mode', '');
            s.loadTargetModeSettings();
          },
        ],
      ],
    },
    {
      name: 'unreadable saves',
      prefix: 'tpg_midpoint',
      seed: { tpg_midpoint_targets: '{not json', tpg_midpoint_target_prov: '{bad', tpg_targets: JSON.stringify([{ id: 'shared-1', input: LIBERTY }]) },
      steps: [
        ['loadTargets', (s) => s.loadTargets()],
        [
          'a readable provenance, unreadable targets',
          (s) => {
            localStorage.setItem('tpg_midpoint_target_prov', JSON.stringify(API_ROUND));
            s.loadTargets();
          },
        ],
        [
          'an unreadable provenance, readable targets',
          (s) => {
            localStorage.setItem('tpg_midpoint_target_prov', 'nope');
            localStorage.setItem('tpg_midpoint_targets', JSON.stringify([{ id: 'saved-1', input: EIFFEL }]));
            s.loadTargets();
          },
        ],
      ],
    },
    {
      name: 'a storage that refuses writes',
      prefix: 'tpg_closest',
      full: true,
      steps: [
        ['a coordinate typed', (s) => s.updateTargetInput(first(s), EIFFEL)],
        [
          'saveTargetModeSettings',
          (s) => {
            s.setTargetMode('circle');
            s.saveTargetModeSettings();
          },
        ],
        ['the provenance set', (s) => s.setProvenance(API_ROUND)],
        ['clearTargets', (s) => s.clearTargets()],
      ],
    },
  ];
  return all.map((c) => storeCase(kit, c));
}
