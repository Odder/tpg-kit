// The ShareModal cases: the nav's Share button on a page without a share of its own (the site's
// shareFallback slot), played against their recording by share-modal.equivalence.test.tsx. A case uses
// only the modal's props, the stores it reads (the closest store's mode, players and single dataset; the
// analysis store's teams), localStorage (the targets, the map's style and projection, the overlays) and
// the three things it reaches beyond the page: the short link (the site's client's), the clipboard and
// the router's location.
//
// What a case pins: every section the modal offers (getShareableSections' targets, map view, style,
// projection, polygon filter and overlay, and the player sections it builds itself) on each page kind
// (/closest/single, /closest/multi in each mode, /midpoint/multi), the link the checked sections make,
// unchecking one, shortening (and a failure), copying (and the fallback when the clipboard refuses),
// on a desktop and a phone. The frames are the whole body (the modal is a Portal); the log has every
// shortening and copy. All synthetic (D24): player-a style names, public landmarks, made-up maps.
import { createRouter, memoryHistory } from '@solidjs/router';
import type { ClosestPlayer, PlayerData, Team } from '@tpg-kit/geo';
import { type Component, createSignal, flush as flushSolid } from 'solid-js';
import { $, $$, type Case, click, type Log, type Step } from '../../../tooling/vitest/equiv.test-utils';

/** What a test provides: the modal and the setters of the stores it reads (the same module instances it imports). */
export interface ShareKit {
  // biome-ignore lint/suspicious/noExplicitAny: the modal is taken as it is (its mapRef is a MapLibre map; the cases pass a stand-in)
  ShareModal: Component<any>;
  closest: {
    setMode(mode: 'single' | 'multi' | 'group'): void;
    setPlayers(set: () => ClosestPlayer[]): void;
    setSinglePlayerData(data: PlayerData | null): void;
  };
  analysis: { setTeams(set: () => Team[]): void };
}

// ── The short link and the clipboard ────────────────────────────────────────

let current: Log | null = null;
let shortAnswer: string | Error = 'https://site.example.invalid/s/Short01';

/** The short link the modal asks for (siteApi().shortLinks.shorten, mocked). */
export async function shorten(url: string): Promise<string> {
  current?.(`shorten ${url}`);
  await Promise.resolve();
  if (shortAnswer instanceof Error) throw shortAnswer;
  return shortAnswer;
}

function clipboard(log: Log, works: boolean): () => void {
  const nav = navigator as unknown as Record<string, unknown>;
  const own = Object.getOwnPropertyDescriptor(nav, 'clipboard');
  Object.defineProperty(nav, 'clipboard', {
    configurable: true,
    value: {
      writeText: (text: string) => {
        log(`clipboard.writeText ${text}`);
        return works ? Promise.resolve() : Promise.reject(new Error('not allowed'));
      },
    },
  });
  const doc = document as unknown as Record<string, unknown>;
  const ownExec = Object.getOwnPropertyDescriptor(doc, 'execCommand');
  Object.defineProperty(doc, 'execCommand', {
    configurable: true,
    value: (command: string) => {
      const input = document.querySelector('body > input') as HTMLInputElement | null;
      log(`document.execCommand ${command} ${input?.value ?? '(no input)'}`);
      return true;
    },
  });
  return () => {
    if (own) Object.defineProperty(nav, 'clipboard', own);
    else delete nav.clipboard;
    if (ownExec) Object.defineProperty(doc, 'execCommand', ownExec);
    else delete doc.execCommand;
  };
}

// ── Data ────────────────────────────────────────────────────────────────────

const EIFFEL = { lat: 48.8584, lng: 2.2945 };
const COLOSSEUM = { lat: 41.8902, lng: 12.4922 };
const LIBERTY = { lat: 40.6892, lng: -74.0445 };
const OPERA = { lat: -33.8568, lng: 151.2153 };

const data = (name: string, source: PlayerData['source'], points: { lat: number; lng: number }[], discordId?: string): PlayerData => ({
  source,
  name,
  ...(discordId ? { discordId } : {}),
  points: points.map((p, i) => ({ ...p, description: `spot ${i + 1}` })),
});
const player = (id: string, name: string, d: PlayerData): ClosestPlayer => ({ id, name, color: '#3b82f6', data: d });

/** A map's view, as the modal reads it from a MapLibre map. */
const MAP = { getCenter: () => ({ lat: 48.12345, lng: 2.98765 }), getZoom: () => 5.25 };

const TARGETS = {
  tpg_closest_targets: JSON.stringify([
    { id: 't1', input: '48.8584, 2.2945', lineEndInput: '41.8902, 12.4922' },
    { id: 't2', input: 'not a place', lineEndInput: '' },
    { id: 't3', input: '40.6892, -74.0445', lineEndInput: '' },
  ]),
  tpg_closest_target_mode: JSON.stringify({ mode: 'line', circleRadius: 500 }),
};
const OVERLAYS = {
  tpg_map_tile_style: 'satellite',
  tpg_map_projection: 'globe',
  tpg_polygon_filter_url: 'https://www.google.com/maps/d/viewer?mid=mock-area-1',
  tpg_polygon_filter_mode: 'outside',
  tpg_kml_overlay_url: 'https://www.google.com/maps/d/viewer?mid=mock-alpha-1',
};

// ── Cases ───────────────────────────────────────────────────────────────────

interface Setup {
  path: string;
  storage?: Record<string, string>;
  viewport?: 'desktop' | 'phone';
  map?: boolean;
  stores(k: ShareKit): void;
  clipboard?: boolean;
  short?: string | Error;
}

const step = (name: string, act: (log: Log) => unknown): Step => ({ name, act: async (log) => void (await act(log)) });
const flush = () => new Promise<void>((r) => setTimeout(r, 0));

let open = () => {};

/** A case: the modal in a router at the page's path, the stores set, opened at the first step. */
function shareCase(k: ShareKit, id: string, setup: Setup, steps: Step[]): Case {
  let restore = () => {};
  return {
    id: `ShareModal: ${id}`,
    viewport: setup.viewport,
    seed: setup.storage,
    before: () => {
      k.closest.setMode('single');
      k.closest.setPlayers(() => []);
      k.closest.setSinglePlayerData(null);
      k.analysis.setTeams(() => []);
      setup.stores(k);
      // the modal mounts next and must find the stores written: a write shows at Solid's flush
      flushSolid();
      shortAnswer = setup.short ?? 'https://site.example.invalid/s/Short01';
    },
    view: (log) => {
      current = log;
      restore = clipboard(log, setup.clipboard ?? true);
      const [isOpen, setOpen] = createSignal(false);
      open = () => setOpen(true);
      const Router = createRouter({ routes: [{ path: '*all', component: () => null }], history: memoryHistory(setup.path) });
      return (
        <Router>
          {() => (
            <k.ShareModal
              isOpen={isOpen()}
              onClose={() => {
                log('onClose');
                setOpen(false);
              }}
              {...(setup.map ? { mapRef: MAP } : {})}
            />
          )}
        </Router>
      );
    },
    steps: [
      step('open', () => open()),
      ...steps,
      step('done', () => {
        restore();
        current = null;
      }),
    ],
  };
}

const checkbox = (label: string) => {
  const row = $$('label').find((l) => l.textContent?.includes(label));
  if (!row) throw new Error(`no section "${label}"`);
  return row.querySelector('input') as HTMLInputElement;
};
const button = (text: string) => {
  const b = $$('button').find((x) => x.textContent?.trim() === text);
  if (!b) throw new Error(`no button "${text}"`);
  return b;
};
const toggle = (label: string) => step(`toggle ${label}`, () => click(checkbox(label)));
const press = (text: string) =>
  step(text, async () => {
    click(button(text));
    for (let i = 0; i < 5; i++) await flush();
  });
const closeButton = () => step('close', () => click($('h2')?.parentElement?.parentElement?.querySelector('button') ?? null));

export function cases(k: ShareKit): Case[] {
  return [
    shareCase(
      k,
      'Closest single with a tracker player, line targets, the map, its style and projection, the filter and the overlay',
      {
        path: '/closest/single',
        storage: { ...TARGETS, ...OVERLAYS },
        map: true,
        stores: (s) => s.closest.setSinglePlayerData(data('player-a', 'user', [EIFFEL, COLOSSEUM], '100000000000000001')),
      },
      [
        toggle('Map view'),
        toggle('Projection'),
        toggle('Projection'),
        press('Shorten'),
        toggle('Targets'),
        press('Shorten'),
        press('Copy Link'),
        closeButton(),
      ],
    ),
    shareCase(
      k,
      'Closest single with a CSV dataset on a phone; the clipboard refuses, so the fallback copies',
      {
        path: '/closest/single',
        viewport: 'phone',
        storage: {
          tpg_closest_targets: JSON.stringify([{ id: 't1', input: '-33.8568, 151.2153', lineEndInput: '' }]),
          tpg_closest_target_mode: JSON.stringify({ mode: 'circle', circleRadius: 120 }),
        },
        clipboard: false,
        stores: (s) => s.closest.setSinglePlayerData(data('', 'csv', [OPERA])),
      },
      [press('Copy Link'), step('backdrop', () => click($('div.fixed')))],
    ),
    shareCase(
      k,
      'Closest multi with picked tracker players: shared by name',
      {
        path: '/closest/multi',
        stores: (s) => {
          s.closest.setMode('multi');
          s.closest.setPlayers(() => [
            player('p1', 'player-a', data('player-a', 'user', [EIFFEL], '100000000000000001')),
            player('p2', 'player-b', data('player-b', 'user', [COLOSSEUM, LIBERTY], '100000000000000002')),
            player('p3', 'player-c', data('', null, [])),
          ]);
        },
      },
      [toggle('Players (by name)'), toggle('Players (by name)')],
    ),
    shareCase(
      k,
      'Closest multi with a mixed roster: shared by points; the short link fails',
      {
        path: '/closest/multi',
        storage: {
          tpg_map_tile_style: 'dark',
          tpg_map_projection: 'mercator',
          tpg_polygon_filter_url: 'https://example.invalid/maps/d/viewer?mid=x',
          tpg_kml_overlay_url: 'not a url',
        },
        short: new Error('Too many short links. Try again in a minute.'),
        stores: (s) => {
          s.closest.setMode('multi');
          s.closest.setPlayers(() => [
            player('p1', 'player-a', data('player-a', 'user', [EIFFEL], '100000000000000001')),
            player('p2', 'player-b', data('round.csv', 'csv', [COLOSSEUM, LIBERTY])),
          ]);
        },
      },
      [press('Shorten'), toggle('Players'), toggle('Players'), press('Shorten')],
    ),
    shareCase(
      k,
      'Closest in group mode: no player section; the midpoint targets are not this page’s',
      {
        path: '/closest/group',
        storage: { tpg_midpoint_targets: JSON.stringify([{ id: 'm1', input: '48.8584, 2.2945', lineEndInput: '' }]) },
        stores: (s) => {
          s.closest.setMode('group');
          s.closest.setPlayers(() => [player('p1', 'player-a', data('player-a', 'csv', [EIFFEL]))]);
        },
      },
      [],
    ),
    shareCase(
      k,
      'Midpoint: teams as a flat roster (unnamed players named after their team), a team with an empty player left out',
      {
        path: '/midpoint/multi',
        storage: {
          tpg_midpoint_targets: JSON.stringify([
            { id: 'm1', input: '48.8584, 2.2945', lineEndInput: '' },
            { id: 'm2', input: '41.8902, 12.4922', lineEndInput: '' },
          ]),
          tpg_midpoint_target_mode: JSON.stringify({ mode: 'circle', circleRadius: 75 }),
          tpg_polygon_filter_url: 'https://www.google.com/maps/d/viewer?mid=mock-area-1',
        },
        map: true,
        stores: (s) =>
          s.analysis.setTeams(() => [
            {
              id: 't1',
              name: 'Team 1',
              color: '#3b82f6',
              playerA: data('player-a', 'user', [EIFFEL], '100000000000000001'),
              playerB: data('', 'csv', [COLOSSEUM, OPERA]),
            },
            { id: 't2', name: 'Team 2', color: '#a855f7', playerA: data('player-c', 'csv', [LIBERTY]), playerB: data('', null, []) },
          ]),
      },
      [toggle('Teams'), press('Copy Link')],
    ),
    shareCase(k, 'Nothing to share', { path: '/midpoint/single', stores: () => {} }, [closeButton()]),
  ];
}
