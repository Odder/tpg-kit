// The world the community cases run in, put in place per case: the editor's (editor.world.test-utils.ts:
// the Google Sheet at its CSV export, the held timers, the seeded Math.random, the pinned locale, what
// was saved), the stand-ins' (community.world.test-utils.ts), and:
//
// - The community Worker: the mock's fake (@tpg-kit/client's mock, D40, D60) over its synthetic world
//   (MOCK_CSVS: player-a's public CSV tagged SERVER-A, player-b's list-only one shared with player-a and
//   player-f, player-c's private one, player-f's public one tagged SERVER-B), at the test site's Worker
//   URL. The site is a Worker site, so its client (siteApi()) calls the global fetch, which answers that
//   URL from the fake. The pages call that client through siteApi(), and every request is logged as it was
//   made (URL and init, byte for byte, by the editor world's fetch), then its answer's status.
// - The clock: My CSV polls every 2 s (window.setInterval, held here); `tick` runs the poll once, with
//   the page's clock and the mock's 2 s on. The cases start at the mock's epoch, so its CSVs were last
//   updated one to four days before.
// - window.confirm: the case's answer, logged. My CSV's warning when a quiet sheet read fails: logged.
// - Saved datasets the page opens with, written as the CSV editor saves them (saveDatasets).
import type { Point } from '@tpg-kit/geo';
import { vi } from 'vitest';
// By their files: @tpg-kit/client/mock doesn't export the control's factory.
import { createMockControl, type MockControl } from '../../../packages/client/src/mock/control';
import { CAST, type CastKey, MOCK_EPOCH, MOCK_TRACKERS_SHEET } from '../../../packages/client/src/mock/seed';
import type { MockState } from '../../../packages/client/src/mock/state';
import type { Log } from '../../../tooling/vitest/equiv.test-utils';
import { adoptSession, bindWorld } from './community.world.test-utils';
import { install, type Setup, SHEET_URL, type World } from './editor.world.test-utils';

/** The test site's Worker (editor.site.test-utils.tsx's), where the mock's fake answers. */
export const WORKER = 'https://api.example.invalid';
/** The test site's contact (D61): a channel, no person. */
export const CONTACT = 'the CSV channel on Discord';
/** Where the cases' clock starts: the mock's epoch, 2030-03-14 12:00 UTC. */
export const COMMUNITY_CLOCK = MOCK_EPOCH;
export const DAY = 86_400_000;
/** My CSV's poll (SYNC_POLL_INTERVAL_MS). */
const POLL = 2_000;

/** A saved dataset the page opens with. */
export interface SeedDataset {
  id: string;
  name: string;
  points: Point[];
  /** When it was last edited (default a day before the cases' clock). */
  modifiedAt?: number;
  /** It follows the mock's sheet (MOCK_DATASET_SHEET), not read yet. */
  sheet?: boolean;
  /** It's kept in sync with a tracker player. */
  link?: { playerId: string; playerName: string; syncedAt: number };
}

export interface CommunitySetup extends Setup {
  /** The mock's world: 'world' (the default) or 'empty' (nobody has published anything). */
  community?: 'world' | 'empty';
  /** Who is signed in as the page opens; nobody by default. */
  signedIn?: CastKey;
  /** Saved datasets, written before the page opens. */
  datasets?: SeedDataset[];
  /** What window.confirm answers (yes by default). */
  confirm?: boolean;
  viewport?: 'desktop' | 'phone';
  /** A change to the mock's world before the page opens (another CSV published). */
  edit?: (state: MockState) => void;
  /** On a mock site: its backend's control, which the site's client already talks to (a session there is valid for it). */
  control?: MockControl;
}

export interface CommunityWorld {
  setup: CommunitySetup;
  log: Log;
  /** The editor's world underneath: the tracker (importTracker), the sheet. */
  editor: World;
  control: MockControl;
  /** What window.confirm answers now. */
  confirm: boolean;
  /** Sign a cast member in: the mock's session, the user and their servers. */
  signIn(who: CastKey): void;
}

let current: CommunityWorld | null = null;
const intervals: { id: object; fn: () => void }[] = [];

export const community = (): CommunityWorld => {
  if (!current) throw new Error('no community case is running');
  return current;
};

/** Puts the case's world in place (the editor's, then the community's); returns the world and the undo. */
export function installCommunity(setup: CommunitySetup, log: Log): { world: CommunityWorld; restore: () => void } {
  vi.setSystemTime(COMMUNITY_CLOCK);
  const base = install(setup, log);
  const restores: (() => void)[] = [];
  const replace = <T extends object>(target: T, key: PropertyKey, value: unknown) => {
    const own = Object.getOwnPropertyDescriptor(target, key);
    Object.defineProperty(target, key, { configurable: true, writable: true, value });
    restores.push(() => (own ? Object.defineProperty(target, key, own) : delete (target as Record<PropertyKey, unknown>)[key]));
  };

  const control =
    setup.control ??
    createMockControl({
      seed: setup.community ?? 'world',
      origin: location.origin,
      baseUrl: WORKER,
      botUrl: 'https://bot.example.invalid',
      challongeBase: `${location.origin}/challonge`,
      trackersSheet: MOCK_TRACKERS_SHEET,
      startTime: COMMUNITY_CLOCK,
      randomSeed: setup.seed ?? 1,
    });
  if (setup.edit) control.edit(setup.edit);
  // The Worker's requests reach the mock's fake; the editor world's fetch has logged each as it was made.
  base.world.upstream = (url, init) =>
    url.startsWith(`${WORKER}/`)
      ? control.fetch(url, init).then((res) => {
          log(`  answered ${res.status}`);
          return res;
        })
      : undefined;

  const world: CommunityWorld = {
    setup,
    log,
    editor: base.world,
    control,
    confirm: setup.confirm ?? true,
    signIn(who) {
      const t = control.signIn(who);
      const u = CAST[who];
      adoptSession({ discord_id: u.id, username: u.username, global_name: u.global_name, avatar: u.avatar }, t, u.guildsScope ? [...u.guilds] : null);
      log(`signed in as ${u.username}`);
    },
  };
  current = world;
  bindWorld({ log, control });
  restores.push(() => {
    bindWorld(null);
    current = null;
  });

  // My CSV's poll: held, run by `tick`.
  intervals.length = 0;
  for (const target of new Set<object>([window, globalThis])) {
    replace(target, 'setInterval', (fn: () => void) => {
      const id = { poll: true };
      intervals.push({ id, fn });
      return id;
    });
    replace(target, 'clearInterval', (id: unknown) => {
      const i = intervals.findIndex((h) => h.id === id);
      if (i >= 0) intervals.splice(i, 1);
    });
  }
  restores.push(() => {
    intervals.length = 0;
  });
  replace(window, 'confirm', (text: string) => {
    log(`confirm ${JSON.stringify(text)} → ${world.confirm ? 'yes' : 'no'}`);
    return world.confirm;
  });
  // My CSV warns when a quiet re-read of the sheet fails.
  const warn = console.warn;
  replace(console, 'warn', (...args: unknown[]) => {
    if (typeof args[0] === 'string' && args[0].startsWith('[my-csv]'))
      log(
        `console.warn ${args[0]} ${args
          .slice(1)
          .map((a) => (a instanceof Error ? `${a.name}: ${a.message}` : String(a)))
          .join(' ')}`,
      );
    else warn(...args);
  });

  return {
    world,
    restore: () => {
      for (const r of restores.reverse()) r();
      base.restore();
    },
  };
}

/** My CSV's poll, once: the page's clock and the mock's 2 s on, then every held interval. */
export function tick(): void {
  const w = community();
  vi.setSystemTime(Date.now() + POLL);
  w.control.advance(POLL);
  for (const h of [...intervals]) h.fn();
}

/**
 * Saved datasets, written as the CSV editor saves them (@tpg-kit/browser/datasets: the IndexedDB record
 * and the index in localStorage), each with its own id. A sheet
 * dataset follows the mock's sheet, not read yet; a linked one follows a tracker player.
 */
export async function saveDatasets(list: SeedDataset[]): Promise<void> {
  if (list.length === 0) return;
  const { datasetFromPoints, saveDataset } = await import('@tpg-kit/browser/datasets');
  const { newSheetSource } = await import('@tpg-kit/import');
  for (const d of list) {
    const ds = datasetFromPoints(d.name, d.points);
    const at = d.modifiedAt ?? COMMUNITY_CLOCK - DAY;
    Object.assign(ds, { id: d.id, createdAt: at - DAY, modifiedAt: at });
    if (d.sheet) ds.sheet = newSheetSource(SHEET_URL);
    if (d.link) ds.link = { ...d.link, hidden: [] };
    await saveDataset(ds, d.points.length);
    // The kv layer picks IndexedDB when it loads: loaded before fake-indexeddb, it would write here instead, where the datasets store never reads.
    if (localStorage.getItem(`tpg_dataset:${d.id}`) !== null)
      throw new Error('the datasets store wrote to localStorage: install fake-indexeddb before @tpg-kit/browser loads');
  }
}
