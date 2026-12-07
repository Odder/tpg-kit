// The golden cases for the Hashed TPG (/analysis/hash), played against their recording by
// hash.equivalence.test.tsx. A case uses only DOM events, the storage, the router's URL and the world
// (hash.world.test-utils.ts says what the page reads there; hash.probes.test-utils.tsx what the map and
// two widgets write down).
//
// Each case mounts the page in a router at /analysis/hash, over a fresh world and a fresh recording map.
// Its steps type, click and choose, then wait until the page is quiet (`settle`: held timers fired, no
// lookup, Worker reply, tile or download on its way). The hash-speed readout reads the client's counters
// on an interval, which fires only when a case says (`tick`).
//
// The cases cover photos scored (a dataset's standings, a row's submissions, the menu's lines on a photo
// and on the map, a photo ignored and back, points added), the game's rules (the max-points radius, the
// fudge, the precision), the layers, the reverse hashing (perfect spots, max-points spots near the photos,
// a spot focused, the best spot on screen and near a click, the nearest max-points spot to a photo and to
// a click), the good spots' field tiles through the hash Worker, the hash-speed readout and its cell
// counts, rosters built by the search and by pastes, the hash check, a reload restoring the stored
// roster, targets and choices, and a phone in miles.
import { createRouter, memoryHistory, useLocation } from '@solidjs/router';
import type { JSX } from '@solidjs/web';
import { createEffect, onCleanup } from 'solid-js';
import {
  $,
  $$,
  type Case,
  click,
  key,
  type Log,
  paste,
  play,
  type Run,
  type SerialiseOptions,
  type Step,
  typeInto,
} from '../../../tooling/vitest/equiv.test-utils';
import { resetMap } from './hash.probes.test-utils';
import { elapse, install, quietly, SECOND_TARGET, type Setup, settle, TARGET, tickIntervals } from './hash.world.test-utils';

// biome-ignore lint/suspicious/noExplicitAny: the page is taken as it is.
type Any = any;

/** What a test provides: the page and its wrapper. */
export interface Kit {
  Hash: (props: Any) => JSX.Element;
  Frame: (props: { children: JSX.Element }) => JSX.Element;
}

const flush = () => new Promise<void>((r) => setTimeout(r, 0));

/**
 * A recording with every run of 17 or more digits written in groups of six (a small distance, written in
 * full, has long fractions), as the goldens keep them (the privacy sweep reads such a run as an id). Both
 * sides group theirs the same way, in playCase.
 */
export function grouped(run: Run): Run {
  const g = (s: string) => s.replace(/\d{17,}/g, (m) => m.match(/\d{1,6}/g)!.join(' '));
  return { frames: run.frames.map((f) => ({ ...f, dom: g(f.dom) })), log: run.log.map(g), storage: run.storage };
}

/** Start the case on a fresh recording map, then play it (`opts` is play()'s), its long digit runs grouped. */
export async function playCase(_k: Kit, c: Case, opts: SerialiseOptions = {}): Promise<Run> {
  resetMap();
  await flush();
  return grouped(await play(c, opts));
}

// ── steps ──

/** A step that does something, then waits until the page is quiet (`quiet`: without firing a held timer). */
const step = (name: string, act: (log: Log) => unknown, quiet = false): Step => ({
  name,
  act: async (log) => {
    await act(log);
    await (quiet ? quietly() : settle());
  },
});

const words = (e: Element) => (e.textContent ?? '').replace(/\s+/g, ' ').trim();
/** The one element matching `selector` whose words are `text` (or start with it). */
function find(selector: string, text: string, prefix = false): HTMLElement {
  const all = [...document.body.querySelectorAll(selector)].filter((e) => (prefix ? words(e).startsWith(text) : words(e) === text));
  if (all.length !== 1) throw new Error(`${all.length} ${selector} with the words ${JSON.stringify(text)}${prefix ? '…' : ''}`);
  return all[0] as HTMLElement;
}
/** The `nth` button (0-based) whose words are `text`. */
function nthButton(text: string, nth: number): HTMLElement {
  const all = $$('button').filter((e) => words(e) === text);
  if (!all[nth]) throw new Error(`no button ${JSON.stringify(text)} #${nth + 1} (${all.length})`);
  return all[nth] as HTMLElement;
}
const press = (text: string, prefix = false) => step(`click "${text}"`, () => click(find('button', text, prefix)));
const pressNth = (text: string, nth: number) => step(`click "${text}" #${nth + 1}`, () => click(nthButton(text, nth)));
const byTitle = (title: string, nth = 0) =>
  step(`click [${title}]${nth ? ` #${nth + 1}` : ''}`, () => {
    const all = $$(`[title="${title}"]`);
    if (!all[nth]) throw new Error(`no [title="${title}"] #${nth + 1} (${all.length})`);
    click(all[nth]);
  });
const choose = (el: Element | null, value: string) => {
  if (!el) throw new Error(`nothing to choose ${value} in`);
  (el as HTMLInputElement).value = value;
  el.dispatchEvent(new Event('change', { bubbles: true }));
};
/** A box by its title ("Any other radius"), a value typed in and committed. */
const box = (title: string, value: string) => step(`${title}: ${value}`, () => choose($(`input[title="${title}"]`), value));
/** The probe's menu: a sub-setting's control ("rings:Distance"). */
const sub = (name: string) => $(`[data-probe-sub="${name}"]`);
const set = (name: string, value: string) => step(`${name}: ${value}`, () => choose(sub(name), value));
const toggle = (name: string) => step(`${name} toggled`, () => click(sub(name)));
const layerSwitch = (id: string) => step(`the ${id} layer`, () => click(find('button', `layer ${id}`)));
const typeTarget = (value: string, which = 'target: type #1') =>
  step(`${which.replace('target: ', '')}: ${value}`, () => {
    typeInto($('[data-probe="target-input"]'), value);
    click(find('button', which));
  });
/** Photos loaded by the picker probe: the page's (or the player editor's). */
const load = (what: string, who: 'page' | 'member' = 'page') =>
  step(`picker ${who}: ${what}`, () => click(find('button', `picker ${who === 'page' ? 'hash_dataset' : 'member'}: load ${what}`)));
/** A standings row (1-based), as a person clicks it. */
const row = (n: number) =>
  step(`row ${n}`, () => {
    const rows = $$('div.rounded-lg.border > button.w-full.px-2');
    if (!rows[n - 1]) throw new Error(`no row ${n} (${rows.length})`);
    click(rows[n - 1]);
  });
/** A selected player's placement (1-based). */
const placement = (n: number) =>
  step(`placement ${n}`, () => {
    const all = $$('button').filter((b) => b.className.includes('px-1.5 py-2 md:py-1 rounded text-left'));
    if (!all[n - 1]) throw new Error(`no placement ${n} (${all.length})`);
    click(all[n - 1]);
  });
/** The `nth` spot row's "Show on the map" (0-based, in the panel's order). */
const spot = (nth: number) => byTitle('Show on the map', nth);
/** The roster's smart input: opened (its sources load), then typed or pasted into. */
const smart = () => $('input[placeholder^="Add players"]');
const openSmart = step('open the add-players input', () => click(smart()));
/** A row of the smart input's dropdown, by its label (the row takes the click). */
const pick = (label: string, prefix = false) =>
  step(`pick "${label}"`, () => {
    const all = $$('div.fixed *').filter((e) => e.children.length === 0 && (prefix ? words(e).startsWith(label) : words(e) === label));
    if (all.length !== 1) throw new Error(`${all.length} rows labelled ${JSON.stringify(label)}`);
    click(all[0]);
  });
const search = (text: string) => step(`search "${text}"`, () => typeInto(smart(), text));
const pasteIn = (name: string, text: string) => step(`paste ${name}`, () => paste(smart(), text));
/** The hash check's box. */
const check = (text: string) => step(`check "${text}"`, () => typeInto($('input[placeholder="41.021975, -83.922158"]'), text));
/** The bottom strip's copy (the selected submission's). */
const stripCopy = step('copy the selection', () => click($('div.bottom-6 button')));
/** The hash-speed readout's interval fires (it reads the client's counters). */
const tick = step('the readout ticks', () => tickIntervals());
/** The precision select ("Submissions use"). */
const precision = (value: string) =>
  step(`submissions use ${value}`, () => choose($$('select').find((s) => s.querySelector('option[value="6-8"]')) ?? null, value));

/** Logs where the router is whenever it moves. */
function Where(props: { log: Log }) {
  const location = useLocation();
  createEffect(
    () => `${location.pathname}${location.search}`,
    (at) => {
      props.log(`location ${at}`);
    },
  );
  return null;
}

interface CaseOpts {
  seed?: Record<string, string>;
  setup?: Setup;
  viewport?: 'desktop' | 'phone';
}

/** The page at /analysis/hash, opened, then the steps: what every case here is, and what a test of its own plays. */
export function pageCase(k: Kit, id: string, steps: Step[], opts: CaseOpts = {}): Case {
  return {
    id,
    seed: opts.seed,
    viewport: opts.viewport,
    view: (log: Log) => {
      const world = install(opts.setup ?? {}, log);
      onCleanup(() => world.restore());
      const Router = createRouter({
        routes: [
          { path: '/analysis/hash', component: k.Hash },
          { path: '*all', component: () => <p>elsewhere</p> },
        ],
        history: memoryHistory('/analysis/hash'),
      });
      return (
        <Router>
          {(p) => (
            <k.Frame>
              <Where log={log} />
              {p.children}
            </k.Frame>
          )}
        </Router>
      );
    },
    steps: [step('open', () => {}), ...steps],
  };
}

/** A Discord thread: two players' submissions, one posting twice (the last one counts). */
const THREAD = [
  'player-l — Today at 2:47 PM',
  '48.85841234, 2.29451234',
  'Image',
  'player-m — Today at 2:48 PM',
  '45.4642, 9.19',
  'Image',
  'player-l — Today at 2:52 PM',
  '50.110912345, 8.682154321',
  'Image',
].join('\n');

// ── the cases ──

export function cases(k: Kit): Case[] {
  return [
    pageCase(k, 'photos scored: the standings, a row’s submissions and copy, the menu on a photo and on the map, a photo ignored and back, points added', [
      step('the tab', (log) => log(`title ${document.title}`)),
      typeTarget(TARGET),
      load('photos-a'),
      row(1),
      press('Copy submission'),
      press('Nearest max-points spot'),
      row(1),
      row(2),
      press('right-click hash-dataset-a'),
      press('menu: Copy best submission', true),
      press('map: ignore the point'),
      toggle('points:Show ignored'),
      toggle('points:Show ignored'),
      press('right-click hash-ignored-a'),
      press('map: unignore the point'),
      press('map: close the menu'),
      press('map: right-click'),
      press('menu: Best hash near here'),
      press('menu: Copy best within', true),
      press('menu: Add a point to photos-a.csv'),
      press('map: close the menu'),
      step('P: type a point in', () => key(document.body, 'p')),
      step('the coordinate', () => typeInto($('input[placeholder^="48.8584"]'), '46.204391234, 6.143158765')),
      step('Enter', () => key($('input[placeholder^="48.8584"]'), 'Enter')),
      press('click hash-landed-a'),
      stripCopy,
      byTitle('Clear selection'),
      byTitle('Copy to clipboard'),
      byTitle('Download as TSV'),
    ]),
    pageCase(k, 'the rules: the max-points radius, the fudge and the precision from their chips and boxes; two targets; the layers and their settings', [
      typeTarget(TARGET),
      load('photos-a'),
      pressNth('250 m', 0),
      box('Any other radius', '150'),
      box('Any other radius', '-3'),
      press('Off'),
      box('Any other fudge', '3.5'),
      box('Any other fudge', '80'),
      pressNth('1 m', 0),
      precision('7'),
      precision('exact'),
      row(1),
      precision('6-8'),
      press('target: add'),
      typeTarget(SECOND_TARGET, 'target: type #2'),
      toggle('arcs:Show all'),
      layerSwitch('rings'),
      set('rings:Distance', 'manual'),
      set('rings:Contour at', '900'),
      layerSwitch('zone'),
      set('zone:Radius', '50'),
      layerSwitch('targets'),
      layerSwitch('targets'),
      layerSwitch('hashed'),
      layerSwitch('points'),
      layerSwitch('arcs'),
    ]),
    pageCase(
      k,
      'reverse hashing: the perfect spots, max points near the photos, a spot focused and cleared, the best spot on screen, the nearest max-points spot to a click and to a photo',
      [
        typeTarget(TARGET),
        load('photos-b'),
        press('Reverse hash', true),
        press('+ 13 more'),
        press('show fewer'),
        spot(0),
        pressNth('Copy', 0),
        byTitle('Clear'),
        press('+ 7 more', true),
        spot(3),
        press('Find it'),
        press('map: show the world'),
        press('map: right-click'),
        press('menu: Nearest max-points spot from here'),
        press('map: close the menu'),
        press('click hash-near'),
        press('right-click hash-dataset-a'),
        press('menu: Nearest max-points spot to this point'),
        press('map: close the menu'),
        layerSwitch('near'),
        layerSwitch('perfect'),
        press('Reverse hash', true),
      ],
    ),
    pageCase(k, 'good spots: the field’s tiles through the hash Worker, its settings; the hash-speed readout open and ticking; every cell in reach counted', [
      typeTarget(TARGET),
      load('photos-a'),
      press('map: draw the field'),
      tick,
      byTitle('How fast the hashing is going'),
      tick,
      press('Count'),
      tick,
      press('Reverse hash', true),
      spot(3),
      press('map: draw the field where it flew'),
      tick,
      set('field:Light up spots within', 'leader'),
      set('field:Light up spots within', 'manual'),
      set('field:Distance', '5'),
      set('field:Detail', '6'),
      set('field:Opacity %', '60'),
      press('map: draw the field'),
      tick,
      press('Count again'),
      tick,
      layerSwitch('field'),
      layerSwitch('field'),
    ]),
    pageCase(
      k,
      'roster: players found by the search (the directory, a community CSV, a file), a query with no hits; the standings, placements and the map; a player edited and removed',
      [
        typeTarget(TARGET),
        press('+ add players, or paste a round’s thread'),
        openSmart,
        search('zzqx'),
        search('player'),
        pick('player-l'),
        search('player-p'),
        pick('player-p'),
        search('spots'),
        search('player-r'),
        pick('player-r spots'),
        row(1),
        placement(2),
        press('Reverse hash', true),
        row(2),
        press('click hash-roster-raw group 1'),
        press('right-click hash-roster-raw group 2'),
        press('map: ignore the point'),
        press('map: close the menu'),
        press('click hash-roster-best #1'),
        press('click hash-roster-landed group 2'),
        byTitle('Edit player', 1),
        step('rename', () => choose($('input[type="text"][class*="text-sm"]'), 'player-l2')),
        load('photos-b', 'member'),
        byTitle('Playing — click to bench'),
        press('Done'),
        byTitle('Remove player', 2),
      ],
    ),
    pageCase(k, 'roster pastes: a thread, a name list with an unknown name, two columns for teams; replace all; the exports', [
      typeTarget(TARGET),
      press('+ add players, or paste a round’s thread'),
      openSmart,
      pasteIn('a thread', THREAD),
      pick('Add 2 players from the thread'),
      openSmart,
      pasteIn('a name list', 'player-m\nplayer-n\nnobody-here'),
      pick('Add 2 matched players'),
      openSmart,
      pasteIn('an unknown name in two columns', 'player-l\tnobody-here\nplayer-n\tplayer-o'),
      pasteIn('two columns', 'player-l\tplayer-m\nplayer-n\tplayer-o'),
      pick('Replace all with these 2 teams'),
      row(1),
      byTitle('Copy to clipboard'),
      byTitle('Download as TSV'),
    ]),
    pageCase(k, 'the hash check: not a coordinate, a coordinate without a target, then scored; fudged; the fudge off', [
      check('nonsense'),
      check('48.85661234, 2.35221987'),
      typeTarget(TARGET),
      check('46.204391234, 6.143158765'),
      press('Off'),
      check('-33.8688, 151.2093'),
    ]),
    pageCase(
      k,
      'a reload: the stored targets, roster, display choices and ignored points read back',
      [row(1), toggle('points:Show ignored'), press('Reverse hash', true), byTitle('Collapse', 1)],
      {
        seed: {
          tpg_hash_targets: JSON.stringify([
            { id: 'stored-target-1', input: TARGET, lineEndInput: '' },
            { id: 'stored-target-2', input: SECOND_TARGET, lineEndInput: '' },
          ]),
          tpg_hash_target_mode: JSON.stringify({ mode: 'point', circleRadius: 120 }),
          tpg_hash_display: JSON.stringify({
            points: true,
            hashed: false,
            arcs: true,
            allPaths: true,
            targets: true,
            showIgnored: false,
            rings: true,
            ringsMode: 'manual',
            ringsDist: 700,
            antipodeZone: true,
            antipodeRadius: 40,
            maxKm: 0.25,
            fudgeKm: 0.001,
            near: false,
            precision: '7',
            field: true,
            fieldMode: 'manual',
            fieldKm: 12,
            fieldDetail: 8,
            fieldOpacity: 45,
            perfect: false,
            speedOpen: true,
          }),
          tpg_hash_ignored: JSON.stringify({ 'roster:m-l': ['48.512345678,2.512345678'] }),
          tpg_hash_roster: JSON.stringify([
            {
              id: 'c-l',
              name: 'player-l',
              color: '#3b82f6',
              members: [
                {
                  id: 'm-l',
                  name: 'player-l',
                  source: 'csv',
                  enabled: true,
                  points: [
                    { lat: 48.512345678, lng: 2.512345678 },
                    { lat: 48.2, lng: 2.8 },
                    { lat: 47.312345678, lng: 9.123456789 },
                  ],
                },
              ],
            },
            {
              id: 'c-t',
              name: 'team-a',
              color: '#a855f7',
              members: [
                { id: 'm-m', name: 'player-m', source: 'csv', enabled: true, points: [{ lat: 41.512345678, lng: 12.412345678 }] },
                { id: 'm-n', name: 'player-n', source: 'csv', enabled: false, points: [{ lat: 52.5, lng: 13.4 }] },
              ],
            },
          ]),
          tpg_selection_hash_dataset: JSON.stringify({ mode: 'csv', csvSourceType: 'upload', filename: 'photos-a.csv' }),
        },
      },
    ),
    pageCase(
      k,
      'on a phone, in miles: the setup bar, the sheet with the reverse hash and the standings, the readout, the copy',
      [
        typeTarget(TARGET),
        load('photos-b'),
        tick,
        press('Reverse hash', true),
        row(2),
        byTitle('How fast the hashing is going'),
        tick,
        press('Count'),
        layerSwitch('rings'),
        byTitle('Copy to clipboard'),
        byTitle('Edit target & data'),
      ],
      { viewport: 'phone', setup: { settings: { distanceUnit: 'miles' } } },
    ),
    // The readout's Scoring (read as the readout opens): rankings less than 50 ms apart are one batch, and
    // one later starts the next: 50 ms later, so the window is pinned at both ends. Last, as the hash
    // client's caches outlive a case.
    pageCase(k, 'the hash-speed readout’s Scoring: rankings together are one batch, one 50 ms later a new one', [
      typeTarget(TARGET),
      load('photos-a'),
      byTitle('How fast the hashing is going'),
      load('photos-b'),
      byTitle('Collapse'),
      byTitle('How fast the hashing is going'),
      step('50 ms pass', () => elapse(50)),
      load('photos-a'),
      byTitle('Collapse'),
      byTitle('How fast the hashing is going'),
    ]),
  ];
}
