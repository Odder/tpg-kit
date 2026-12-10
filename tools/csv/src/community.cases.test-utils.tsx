// My CSV, the community library and a community CSV's page: the cases. community.equivalence.test.tsx
// plays them on the pages and compares them with __fixtures__/community-goldens.json. Each case mounts
// a router at its URL with the section's routes: /csv/mine inside the sign-in gate (the shell's
// RequireAuth), /csv/community and /csv/community/:id, and anything else as a line saying where the
// page went. After every step the log has each request to the community Worker (and its answer's
// status), the sign-in's calls, and every IndexedDB record and localStorage key that changed.
//
// The cases: My CSV signed out (the gate), signed in with no CSV, with one, publishing from the
// editor's handoff, changing who can see it, the live link (an edit published, the Worker's 429, a
// token renewed, a session revoked, a sheet re-read, a tracker player), deleting, a save and a delete
// renewing a refused token, a publish and a wipe renewing one and a delete after the session was
// revoked; the library
// filtered and searched; a CSV's page public, list-only and private, for its owner and for others.
// The data is the mock's synthetic community (D24, D60).
import { createRouter, type MemoryHistoryAdapter, memoryHistory, useLocation } from '@solidjs/router';
import type { Point } from '@tpg-kit/geo';
import type { JSX } from '@solidjs/web';
import { createSignal, onCleanup, Show } from 'solid-js';
import type { Case, Step } from '../../../tooling/vitest/equiv.test-utils';
import { resetTrace } from '../../../ui/map/src/fake-maplibre.test-utils';
import { button, choose, chooseFiles, field, find, type Handoff, later, step, type } from './cases.test-utils';
import { chooseServer, closePreview, pickDataset, resetWidgets, saveVisibility, viewCard } from './community.probes.test-utils';
import { COMMUNITY_CLOCK, type CommunitySetup, community, DAY, installCommunity, saveDatasets, tick } from './community.install.test-utils';
import { logout } from './community.world.test-utils';
import { MOCK_IDS } from '../../../packages/client/src/mock/seed';
import type { MockState } from '../../../packages/client/src/mock/state';
import { SHEET_CSV_EDITED, SHEET_TITLE, settle } from './editor.world.test-utils';
import { resetProbe, resetSeen } from './probes.test-utils';

// biome-ignore lint/suspicious/noExplicitAny: the pages are taken as they are.
type Page = (props: any) => JSX.Element;

/** What a side provides: the three pages, the sign-in gate around My CSV, and the handoff's reader. */
export interface CommunityKit {
  MyCsv: Page;
  CommunityLibrary: Page;
  CommunityCsvDetail: Page;
  RequireAuth: Page;
  /** What My CSV handed the editor (the editor's own reader: it takes it once). */
  takeEditorHandoff: () => Handoff | null;
}

let nav: { history: MemoryHistoryAdapter; open: () => void } | null = null;
const router = () => {
  if (!nav) throw new Error('no community case is running');
  return nav;
};

/** Any other page of the site: where the router went. */
function Elsewhere() {
  const location = useLocation();
  return <p data-elsewhere="">{`another page: ${location.pathname}${location.search}`}</p>;
}

/**
 * A case: the section's routes in a router at `setup.url`, over the case's world, with localStorage
 * seeded. The page mounts at the first step, "open", after the cast member (if any) is signed in and
 * the saved datasets are written. `opening` makes that step (a test that holds the requests passes one
 * that doesn't wait for them).
 */
export function communityCase(k: CommunityKit, id: string, setup: CommunitySetup, steps: Step[], opening: typeof step = step): Case {
  return {
    id,
    viewport: setup.viewport,
    seed: setup.storage,
    view: (log) => {
      resetTrace();
      resetSeen();
      resetProbe();
      resetWidgets();
      const installed = installCommunity(setup, log);
      const [opened, setOpened] = createSignal(false);
      const history = memoryHistory(setup.url);
      nav = { history, open: () => setOpened(true) };
      onCleanup(() => {
        installed.restore();
        nav = null;
      });
      const Mine = () => (
        <k.RequireAuth>
          <k.MyCsv />
        </k.RequireAuth>
      );
      // One router a mount: made as the page opens, over the case's history.
      const Site = () => {
        const Router = createRouter({
          routes: [
            { path: '/csv/mine', component: Mine },
            { path: '/csv/community', component: k.CommunityLibrary },
            { path: '/csv/community/:id', component: k.CommunityCsvDetail },
            { path: '*rest', component: Elsewhere },
          ],
          history,
        });
        return <Router>{(p) => <>{p.children}</>}</Router>;
      };
      return (
        <Show when={opened()}>
          <Site />
        </Show>
      );
    },
    steps: [
      opening('open', async () => {
        if (setup.signedIn) community().signIn(setup.signedIn);
        await saveDatasets(setup.datasets ?? []);
        router().open();
      }),
      ...steps,
    ],
  };
}

/** A step that logs where the router is. */
const where = (name = 'where the page is'): Step => step(name, (log) => log(`location ${router().history.get()}`));
/** A step that goes to another address of the site, as a link the page doesn't own does. */
const go = (name: string, url: string): Step => step(name, () => router().history.set({ value: url, scroll: false }));
/** A step that logs what My CSV handed the editor, as the editor takes it. */
const handed = (k: CommunityKit): Step =>
  step('what the editor is handed', (log) => {
    const h = k.takeEditorHandoff();
    log(
      `handoff ${h === null ? 'none' : h.kind === 'file' ? `a file: ${h.file.name}, ${h.file.size} bytes` : h.kind === 'sheet' ? 'a sheet to link' : `${JSON.stringify(h.name)}: ${JSON.stringify(h.points)}`}`,
    );
  });
/** My CSV's poll, `n` times, the page let settle after each. */
const polls = (name: string, n: number, before?: () => unknown): Step =>
  step(name, async () => {
    await before?.();
    for (let i = 0; i < n; i++) {
      tick();
      await settle();
    }
  });
/** A cast member signs in (elsewhere on the site: the nav's button). */
const signsIn = (name: string, who: Parameters<ReturnType<typeof community>['signIn']>[0]): Step => step(name, () => community().signIn(who));
/** Text typed into the library's search. */
const search = (text: string) => type(field('input[placeholder="Search by name…"]'), text);

const csv = (name: string, lines: string[]) => new File([`${lines.join('\n')}\n`], name, { type: 'text/csv' });

// ─── the data (synthetic) ───

/** The mock's cast, as their ids (MOCK_IDS). */
const ID = { a: MOCK_IDS[0], b: MOCK_IDS[1], c: MOCK_IDS[2], d: MOCK_IDS[3], f: MOCK_IDS[5] };
const SPOT_A: Point = { lat: 48.8584, lng: 2.2945, description: 'Spot A' };
const SPOT_B: Point = { lat: 51.5007, lng: -0.1246, description: 'Spot B' };
const SPOT_C: Point = { lat: 40.6892, lng: -74.0445, description: 'Spot C' };
const SPOT_D: Point = { lat: -33.8568, lng: 151.2153, description: 'Spot D' };
const SPOT_F: Point = { lat: 35.6586, lng: 139.7454, description: 'Spot F' };
const SPOTS = ['name,latitude,longitude', 'Spot A,48.8584,2.2945', 'Spot B,51.5007,-0.1246'];
/**
 * player-d's public CSV, older and bigger than the world's, so the library's three orders differ: five
 * public landmarks, last updated ten days before the cases' clock, no server.
 */
function publishOlderCsv(state: MockState): void {
  const countries = ['AU', 'BR', 'FR', 'JP', 'US'];
  state.csvs.set(ID.d, {
    meta: {
      schema_version: 1,
      discord_id: ID.d,
      display_name: 'player-d',
      display_name_source: 'discord_username',
      username: 'player-d',
      point_count: 5,
      countries,
      country_count: countries.length,
      continents: ['AS', 'EU', 'NA', 'OC', 'SA'],
      continent_count: 5,
      last_updated_ms: COMMUNITY_CLOCK - 10 * DAY,
      visibility: 'public',
    },
    csv: 'lat,lng,description\n-33.8568,151.2153,Opera House\n-22.9519,-43.2105,Christ the Redeemer\n48.8584,2.2945,Eiffel Tower\n35.6586,139.7454,Tokyo Tower\n40.6892,-74.0445,Statue of Liberty\n',
  });
}

/** player-f's CSV (SERVER-B) updated an hour ago, the newest: SERVER-A's comes first for player-b all the same. */
function updateHostsCsv(state: MockState): void {
  const entry = state.csvs.get(ID.f);
  if (!entry) throw new Error("the mock's world has no CSV for player-f");
  entry.meta.last_updated_ms = COMMUNITY_CLOCK - 3_600_000;
}

/** The live link, as My CSV saves it (tpg_community_link). */
const linkTo = (datasetId: string, lastSyncedModTime: number) => ({ tpg_community_link: JSON.stringify({ datasetId, lastSyncedModTime }) });

/** What the editor picker hands over for a saved dataset: its points as the picker reads them, checked as it checks them. */
export async function pickOf(datasetId: string, label: string) {
  const { loadDatasetPoints } = await import('@tpg-kit/shell/sources');
  const { pointsToPublishCsv, validateCommunityCsv } = await import('@tpg-kit/import');
  const points = await loadDatasetPoints(datasetId);
  if (!points) throw new Error(`no dataset ${datasetId}`);
  const result = validateCommunityCsv(pointsToPublishCsv(points));
  if (!result.ok) throw new Error(result.errors.join('; '));
  return { canonicalCsv: result.canonicalCsv, rowCount: result.rowCount, label, datasetId };
}

export function cases(k: CommunityKit): Case[] {
  return [
    // ─── My CSV ───
    communityCase(k, 'My CSV signed out: the gate; player-d signs in with nothing published, and starts in the editor', { url: '/csv/mine', seed: 41 }, [
      step('Continue with Discord', () => button('Continue with Discord').click()),
      signsIn('player-d signs in', 'admin'),
      step('from the CSV editor', () => button('From the CSV editor', { prefix: true }).click()),
      where(),
      handed(k),
      later(),
    ]),

    communityCase(k, 'My CSV with nothing published: a file chosen goes to the editor’s column check', { url: '/csv/mine', seed: 42, signedIn: 'admin' }, [
      step('upload a file', () => button('Upload a file', { prefix: true }).click()),
      step('a file chosen', () => chooseFiles([csv('spots.csv', SPOTS)])),
      where(),
      handed(k),
      later(),
    ]),

    communityCase(k, 'My CSV with nothing published: a Google Sheet goes to the editor to link', { url: '/csv/mine', seed: 43, signedIn: 'admin' }, [
      step('link a Google Sheet', () => button('Link a Google Sheet', { prefix: true }).click()),
      where(),
      handed(k),
      later(),
    ]),

    communityCase(
      k,
      'My CSV published from a file: the card, its map and preview, sharing, the server; then into the editor',
      { url: '/csv/mine', seed: 44, signedIn: 'owner' },
      [
        step('view', () => viewCard('Player A')),
        step('closed', () => closePreview()),
        step('edit in the editor', () => button('Edit in the editor').click()),
        where(),
        handed(k),
        later(),
      ],
    ),

    communityCase(
      k,
      'My CSV publishes the dataset the editor sent back; an edit there is published after the pause',
      {
        url: '/csv/mine?dataset=spots-1&publish=1',
        seed: 45,
        signedIn: 'admin',
        datasets: [{ id: 'spots-1', name: 'Spots', points: [SPOT_A, SPOT_B, SPOT_C] }],
      },
      [
        where('the address after publishing'),
        step('edited in the editor', () => saveDatasets([{ id: 'spots-1', name: 'Spots', points: [SPOT_A, SPOT_B, SPOT_C, SPOT_F], modifiedAt: Date.now() }])),
        polls('the poll sees the edit', 1),
        polls('still settling', 1),
        polls('published', 1),
        polls('nothing new', 1),
        step('open in the editor', () => button('Open in the editor').click()),
        where(),
        later(),
      ],
    ),

    communityCase(
      k,
      'My CSV with a CSV already: the dataset the editor named, picked and published; then the picker again, and cancelled',
      {
        url: '/csv/mine?dataset=spots-2',
        seed: 46,
        signedIn: 'member',
        datasets: [
          { id: 'spots-1', name: 'Spots', points: [SPOT_A, SPOT_B] },
          { id: 'spots-2', name: 'More spots', points: [SPOT_C, SPOT_D, SPOT_F], modifiedAt: COMMUNITY_CLOCK - 2 * DAY },
        ],
      },
      [
        step('picked', async () => pickDataset(await pickOf('spots-2', 'More spots'))),
        step('from the CSV editor again', () => button('From the CSV editor', { prefix: true }).click()),
        step('cancel', () => button('Cancel').click()),
        later(),
      ],
    ),

    communityCase(
      k,
      'My CSV: who can see it (a list, private, a failed save, public again) and its server',
      { url: '/csv/mine', seed: 47, signedIn: 'owner' },
      [
        step('a list: player-b', () => saveVisibility('list', [ID.b])),
        step('private', () => saveVisibility('private', [])),
        step('public, and the Worker fails', () => {
          community().control.fail('PATCH /csvs/me', { status: 500 }, { times: 1 });
          saveVisibility('public', []);
        }),
        step('public again', () => saveVisibility('public', [])),
        step('SERVER-B', () => chooseServer({ id: 'guild-b', label: 'SERVER-B', name: 'Server B', aliases: [] })),
        step('no server', () => chooseServer(null)),
        later(),
      ],
    ),

    communityCase(
      k,
      'My CSV live: the Worker says slow down, a token runs out and is renewed, then the session is revoked',
      {
        url: '/csv/mine',
        seed: 48,
        signedIn: 'owner',
        datasets: [{ id: 'spots-3', name: 'Spots', points: [SPOT_A, SPOT_B] }],
        storage: linkTo('spots-3', COMMUNITY_CLOCK - 2 * DAY),
      },
      [
        polls('the poll sees an edit', 1),
        polls('the Worker says slow down', 2, () =>
          community().control.fail('PUT /csvs/me', { status: 429, body: 'Too many uploads — slow down', headers: { 'Retry-After': '7' } }, { times: 1 }),
        ),
        polls('waiting', 1),
        polls('the token runs out while it waits', 2, () => community().control.expireSession()),
        polls('tried again: refused, and the token renewed', 1),
        polls('published with the new token', 1),
        step('edited again', () => saveDatasets([{ id: 'spots-3', name: 'Spots', points: [SPOT_A, SPOT_B, SPOT_D], modifiedAt: Date.now() }])),
        polls('the session is revoked', 3, () => community().control.revokeSession()),
        later(),
      ],
    ),

    communityCase(
      k,
      'My CSV following a sheet: read as the page opens and published; Refresh from sheet, an edited sheet, an unshared one',
      {
        url: '/csv/mine',
        seed: 49,
        signedIn: 'host',
        datasets: [{ id: 'sheet-1', name: SHEET_TITLE, points: [], sheet: true }],
        storage: linkTo('sheet-1', COMMUNITY_CLOCK - DAY),
      },
      [
        polls('published', 3),
        step('Refresh from sheet', () => button('Refresh from sheet').click()),
        step('the sheet edited, refreshed', () => {
          community().editor.sheet = { csv: SHEET_CSV_EDITED, title: SHEET_TITLE };
          button('Refresh from sheet').click();
        }),
        polls('published again', 3),
        step('the sheet unshared, refreshed', () => {
          community().editor.sheet = null;
          button('Refresh from sheet').click();
        }),
        later(),
      ],
    ),

    communityCase(
      k,
      'My CSV following a tracker player: brought up to date with the tracker before anything is published',
      {
        url: '/csv/mine',
        seed: 50,
        signedIn: 'owner',
        tracker: 'ready',
        datasets: [{ id: 'linked-1', name: 'player-a', points: [SPOT_A], link: { playerId: 'tracker:player-a', playerName: 'player-a', syncedAt: 0 } }],
        storage: linkTo('linked-1', COMMUNITY_CLOCK - DAY),
      },
      [polls('the poll', 1), polls('again', 1), later()],
    ),

    communityCase(
      k,
      'My CSV deleted: not at first, then yes; the live link goes with it',
      {
        url: '/csv/mine',
        seed: 51,
        signedIn: 'host',
        confirm: false,
        datasets: [{ id: 'spots-4', name: 'Spots', points: [SPOT_C] }],
        storage: linkTo('spots-4', COMMUNITY_CLOCK),
      },
      [
        step('delete, then no', () => button('delete your CSV').click()),
        step('delete, then yes', () => {
          community().confirm = true;
          button('delete your CSV').click();
        }),
        later(),
      ],
    ),

    communityCase(k, 'My CSV: everything wiped, and signed out', { url: '/csv/mine', seed: 52, signedIn: 'owner' }, [
      step('wipe everything', () => button('wipe everything').click()),
      later(),
    ]),

    // A refused token on a save or a delete: the site's
    // withAuth renews it once and tries again, and a revoked session signs out. The live link's own
    // renewal is the case above with the Worker's 429.
    communityCase(k, 'My CSV saves after the token ran out (renewed), then after the session was revoked', { url: '/csv/mine', seed: 53, signedIn: 'owner' }, [
      step('the token runs out: private', () => {
        community().control.expireSession();
        saveVisibility('private', []);
      }),
      step('the token runs out: SERVER-B', () => {
        community().control.expireSession();
        chooseServer({ id: 'guild-b', label: 'SERVER-B', name: 'Server B', aliases: [] });
      }),
      step('the session is revoked: public', () => {
        community().control.revokeSession();
        saveVisibility('public', []);
      }),
      later(),
    ]),

    communityCase(
      k,
      'My CSV deleted after the token ran out (renewed): the live link goes with it; then a Google Sheet to link',
      {
        url: '/csv/mine',
        seed: 54,
        signedIn: 'host',
        datasets: [{ id: 'spots-4', name: 'Spots', points: [SPOT_C] }],
        storage: linkTo('spots-4', COMMUNITY_CLOCK - DAY),
      },
      [
        step('the token runs out: delete', () => {
          community().control.expireSession();
          button('delete your CSV').click();
        }),
        later('settled'),
        step('link a Google Sheet', () => button('Link a Google Sheet', { prefix: true }).click()),
        where(),
        handed(k),
        later(),
      ],
    ),

    // The rest of My CSV's calls through withAuth: a publish and a wipe whose token ran out (renewed,
    // tried again), and a delete after the session was revoked, which signs out and leaves the CSV and
    // the live link as they were. A publish after the session was revoked signs out and stops: nothing
    // published, no live link.
    communityCase(
      k,
      'My CSV publishes after the token ran out (renewed)',
      { url: '/csv/mine?dataset=spots-5', seed: 55, signedIn: 'admin', datasets: [{ id: 'spots-5', name: 'Spots', points: [SPOT_A, SPOT_D] }] },
      [
        step('the token runs out: picked', async () => {
          community().control.expireSession();
          pickDataset(await pickOf('spots-5', 'Spots'));
        }),
        later(),
      ],
    ),

    communityCase(
      k,
      'My CSV publish after the session was revoked: signed out; nothing published, no live link',
      { url: '/csv/mine?dataset=spots-5', seed: 58, signedIn: 'admin', datasets: [{ id: 'spots-5', name: 'Spots', points: [SPOT_A, SPOT_D] }] },
      [
        step('the session is revoked: picked', async () => {
          community().control.revokeSession();
          pickDataset(await pickOf('spots-5', 'Spots'));
        }),
        later(),
      ],
    ),

    communityCase(
      k,
      'My CSV delete after the session was revoked: signed out; the CSV and the live link stay',
      {
        url: '/csv/mine',
        seed: 56,
        signedIn: 'host',
        datasets: [{ id: 'spots-4', name: 'Spots', points: [SPOT_C] }],
        storage: linkTo('spots-4', COMMUNITY_CLOCK - DAY),
      },
      [
        step('the session is revoked: delete', () => {
          community().control.revokeSession();
          button('delete your CSV').click();
        }),
        later(),
      ],
    ),

    communityCase(k, 'My CSV: everything wiped after the token ran out (renewed), and signed out', { url: '/csv/mine', seed: 57, signedIn: 'owner' }, [
      step('the token runs out: wipe everything', () => {
        community().control.expireSession();
        button('wipe everything').click();
      }),
      later(),
    ]),

    // ─── the library ───
    communityCase(
      k,
      'the library signed out: the public CSVs, searched by name and by another spelling, sorted, one previewed',
      { url: '/csv/community', seed: 61, edit: publishOlderCsv },
      [
        step('player f', () => search('player f')),
        step('another spelling of player-a', () => search('spotter')),
        step('nobody', () => search('nobody')),
        step('cleared', () => search('')),
        step('most points', () => choose(field('select') as unknown as HTMLSelectElement, 'points')),
        step('by name', () => choose(field('select') as unknown as HTMLSelectElement, 'name')),
        step('view Player A', () => viewCard('Player A')),
        step('closed', () => closePreview()),
        later(),
      ],
    ),

    communityCase(
      k,
      'the library signed in as player-b: their list-only CSV, their server’s first; then signed out',
      { url: '/csv/community', seed: 62, signedIn: 'member', edit: updateHostsCsv },
      [step('view theirs', () => viewCard('player-b')), step('closed', () => closePreview()), step('signed out', () => logout()), later()],
    ),

    communityCase(k, 'the library with nothing published, then the Worker failing', { url: '/csv/community', seed: 63, community: 'empty' }, [
      step('signed in, and the Worker fails', () => {
        community().control.fail('GET /csvs', { status: 500 }, { times: 1 });
        community().signIn('owner');
      }),
      later(),
    ]),

    // ─── a community CSV's page ───
    communityCase(
      k,
      'player-a’s public CSV signed out: its page, map, places, download and contact; then back to the library',
      { url: `/csv/community/${ID.a}`, seed: 71 },
      [
        step('view fullscreen', () => button('View fullscreen').click()),
        step('closed', () => closePreview()),
        step('back to the library', () => find('a', '← Back to library').click()),
        where(),
        later(),
      ],
    ),

    communityCase(
      k,
      'player-b’s list-only CSV: signed out, for player-a (it’s shared with them), for player-c (it isn’t)',
      { url: `/csv/community/${ID.b}`, seed: 72 },
      [
        signsIn('player-a signs in', 'owner'),
        go('to the library', '/csv/community'),
        go('back to the CSV', `/csv/community/${ID.b}`),
        signsIn('player-c signs in', 'outsider'),
        go('to the library again', '/csv/community'),
        go('back to the CSV again', `/csv/community/${ID.b}`),
        later(),
      ],
    ),

    communityCase(k, 'player-c’s private CSV: for player-c, then for player-f', { url: `/csv/community/${ID.c}`, seed: 73, signedIn: 'outsider' }, [
      signsIn('player-f signs in', 'host'),
      go('to the library', '/csv/community'),
      go('back to the CSV', `/csv/community/${ID.c}`),
      later(),
    ]),
  ];
}

export { ID };
