// DataSourcePicker in orders the equivalence cases don't play (there every answer comes back in the
// turn it was asked, and a case mounts once):
// - a requested user (`userRequest`, an imported link's player) against the restored selection: the
//   request wins whichever comes first. One that is there at mount keeps the restore from starting;
//   one that arrives later loads over a restore that landed, and has a restore still on its way drop
//   its answer, a failure too;
// - two opens in one task (two focus events before Solid flushes): the players are asked for once;
// - on a phone, the overlay's field has the focus when the tap that opens it is over, from the tap
//   target and from the chip: iOS shows the keyboard only for a focus made inside the gesture, and
//   the overlay mounts when Solid flushes, so the handler flushes first. Looked at in the same task
//   as the tap, before anything else runs.
import { type JSX, render } from '@solidjs/web';
import { createSignal, flush } from 'solid-js';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { cases } from './datasources.cases.test-utils';
import { kit } from './datasources.kit.test-utils';
import { type Case, play } from './equiv.test-utils';
import { DataSourcePicker, ServicesProvider } from './index';
import { createMockServices } from './mock';
import { routed } from './router.test-utils';
import type { Services } from './services';

beforeAll(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  // the picker's country-map preload, without a geocoder platform here, and the loads made to fail
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterAll(() => vi.restoreAllMocks());
afterEach(() => {
  document.body.innerHTML = '';
  localStorage.clear();
});

const settle = (ms = 30) => new Promise<void>((r) => setTimeout(r, ms));
const mount = (view: () => JSX.Element) => {
  const root = document.createElement('div');
  document.body.append(root);
  return render(view, root);
};

type Request = { id: string; name: string };
const PLAYER_C: Request = { id: 'tracker:player-c', name: 'player-c' };
/** What the picker keeps of a player it loaded, as it stores it. */
const storedPlayer = (name: string) => ({ mode: 'user', discordId: `tracker:${name}`, userName: name });
const STORED_FILE = { mode: 'csv', csvSourceType: 'editor', editorFileId: 'dataset-2', filename: 'Harbours' };

/** The picker under `services`, keeping its selection under `k`, with the page's request for it. */
function page(services: Services, first: Request | null = null) {
  const [request, setRequest] = createSignal<Request | null>(first);
  const loaded: string[] = [];
  const taken: number[] = [];
  const dispose = mount(() =>
    routed(() => (
      <ServicesProvider services={services}>
        <DataSourcePicker
          storageKey="k"
          onDataLoaded={(_points, source, name) => loaded.push(`${source} ${name}`)}
          userRequest={request()}
          onUserRequestConsumed={() => {
            taken.push(loaded.length);
            setRequest(null);
          }}
        />
      </ServicesProvider>
    )),
  );
  return {
    dispose,
    /** Each load the page was told of, in order. */
    loaded,
    /** One entry a request the picker took. */
    taken,
    request: (r: Request) => {
      setRequest(r);
      flush();
    },
  };
}
const chip = () => document.querySelector('div[title="Click to change"] span.text-sm')?.textContent ?? null;
const failure = () => [...document.querySelectorAll('p.text-accent-red')].map((p) => p.textContent?.trim());
const loadingRow = () => [...document.querySelectorAll('div')].some((d) => d.textContent?.trim() === 'Loading points…');

/**
 * `fn`, answering only once `release()` is called (and failing then, with `fail`): a request that is
 * still on its way while the test goes on.
 */
function held<A extends unknown[], T>(fn: (...args: A) => Promise<T>, o: { fail?: boolean } = {}) {
  const waiting: (() => void)[] = [];
  return {
    asked: () => waiting.length,
    fn: async (...args: A): Promise<T> => {
      await new Promise<void>((r) => waiting.push(r));
      if (o.fail) throw new Error('the held request failed');
      return fn(...args);
    },
    release: () => {
      for (const go of waiting.splice(0)) go();
    },
  };
}

describe('a requested user against the restored selection', () => {
  it.each([
    ['a player', () => storedPlayer('player-a')],
    ['a CSV-page file (main let the file land last, over the request)', () => STORED_FILE],
  ])('a request there at mount stands over %s: the stored one is never asked for', async (_what, stored) => {
    const made = createMockServices({ storage: { tpg_selection_k: JSON.stringify(stored()) } });
    const { control } = made;
    // what the picker asks its sources for, to load a selection
    const asked: string[] = [];
    const sources = made.services.sources;
    const services: Services = {
      ...made.services,
      sources: {
        ...sources,
        fetchPlayerData: (id) => {
          asked.push(`player ${id}`);
          return sources.fetchPlayerData(id);
        },
        migrateLegacyFiles: () => {
          asked.push('the old files');
          return sources.migrateLegacyFiles();
        },
        loadEditorFilePoints: (id) => {
          asked.push(`file ${id}`);
          return sources.loadEditorFilePoints(id);
        },
      },
    };
    const picker = page(services, PLAYER_C);
    await settle();
    expect(asked).toEqual(['player tracker:player-c']);
    expect(picker.loaded).toEqual(['user player-c']);
    expect(picker.taken).toEqual([0]);
    expect(chip()).toBe('player-c');
    expect(JSON.parse(control.storage().tpg_selection_k)).toEqual(storedPlayer('player-c'));
    picker.dispose();
  });

  it('a stored upload too, which restores in the same turn', async () => {
    const { services, control } = createMockServices({
      storage: { tpg_selection_k: JSON.stringify({ mode: 'csv', csvSourceType: 'upload', filename: 'mine.csv' }) },
    });
    services.sources.saveToStorage('k', 'lat,lng\n48.8584,2.2945\n', 'mine.csv');
    const picker = page(services, PLAYER_C);
    await settle();
    expect(picker.loaded).toEqual(['user player-c']);
    expect(chip()).toBe('player-c');
    expect(JSON.parse(control.storage().tpg_selection_k)).toEqual(storedPlayer('player-c'));
    picker.dispose();
  });

  it('with no request, the stored selection is restored as before', async () => {
    const { services, control } = createMockServices({ storage: { tpg_selection_k: JSON.stringify(storedPlayer('player-a')) } });
    const picker = page(services);
    await settle();
    expect(picker.loaded).toEqual(['user player-a']);
    expect(picker.taken).toEqual([]);
    expect(chip()).toBe('player-a');
    expect(JSON.parse(control.storage().tpg_selection_k)).toEqual(storedPlayer('player-a'));
    picker.dispose();
  });

  it('a request that arrives once the restore has landed loads over it', async () => {
    const { services, control } = createMockServices({ storage: { tpg_selection_k: JSON.stringify(storedPlayer('player-a')) } });
    const picker = page(services);
    await settle();
    expect(chip()).toBe('player-a');
    picker.request(PLAYER_C);
    await settle();
    expect(picker.loaded).toEqual(['user player-a', 'user player-c']);
    expect(picker.taken).toEqual([1]);
    expect(chip()).toBe('player-c');
    expect(JSON.parse(control.storage().tpg_selection_k)).toEqual(storedPlayer('player-c'));
    picker.dispose();
  });

  // The restore is still loading when the request arrives, and answers after the request's player.
  type Holding = (s: Services) => { services: Services; gate: { asked: () => number; release: () => void } };
  const playerHeld =
    (fail: boolean): Holding =>
    (s) => {
      // only the stored player's data is held: the requested player's answers at once
      const gate = held((id: string) => s.sources.fetchPlayerData(id), { fail });
      const fetchPlayerData: Services['sources']['fetchPlayerData'] = (id) => (id === 'tracker:player-a' ? gate.fn(id) : s.sources.fetchPlayerData(id));
      return { gate, services: { ...s, sources: { ...s.sources, fetchPlayerData } } };
    };
  const communityHeld =
    (fail: boolean): Holding =>
    (s) => {
      const real = s.api.community;
      const gate = held((...args: Parameters<typeof real.getCsv>) => real.getCsv(...args), { fail });
      // the backend is an object with methods of its own kind: every member but getCsv is the real one
      const community = new Proxy(real, {
        get: (target, member) => {
          if (member === 'getCsv') return gate.fn;
          const value = Reflect.get(target, member);
          return typeof value === 'function' ? value.bind(target) : value;
        },
      });
      return { gate, services: { ...s, api: { ...s.api, community } } };
    };
  const migrationHeld: Holding = (s) => {
    const gate = held(() => s.sources.migrateLegacyFiles());
    return { gate, services: { ...s, sources: { ...s.sources, migrateLegacyFiles: gate.fn } } };
  };
  const filePointsHeld: Holding = (s) => {
    const gate = held((id: string) => s.sources.loadEditorFilePoints(id));
    return { gate, services: { ...s, sources: { ...s.sources, loadEditorFilePoints: gate.fn } } };
  };
  /** The first community CSV on the mock's list, as a stored selection. */
  const storedCommunity = async (s: Services) => {
    const [first] = await s.api.community.listCsvs(null);
    return { mode: 'community', communityId: first.discord_id, communityName: first.display_name };
  };

  it.each<[string, (s: Services) => unknown, Holding]>([
    ['a stored player', () => storedPlayer('player-a'), playerHeld(false)],
    ['a stored player whose load then fails', () => storedPlayer('player-a'), playerHeld(true)],
    ['a stored community CSV', storedCommunity, communityHeld(false)],
    ['a stored community CSV whose load then fails', storedCommunity, communityHeld(true)],
    ['a stored CSV-page file, its old files still being copied in', () => STORED_FILE, migrationHeld],
    ['a stored CSV-page file, its points still loading', () => STORED_FILE, filePointsHeld],
  ])('a request that arrives while the restore is still loading has it drop its answer: %s', async (_what, stored, holding) => {
    const made = createMockServices();
    made.services.storage.setItem('tpg_selection_k', JSON.stringify(await stored(made.services)));
    const { services, gate } = holding(made.services);
    const picker = page(services);
    await settle();
    // the restore is on its way: asked, not answered
    expect(gate.asked()).toBe(1);
    expect(picker.loaded).toEqual([]);
    picker.request(PLAYER_C);
    await settle();
    expect(picker.loaded).toEqual(['user player-c']);
    expect(chip()).toBe('player-c');
    gate.release();
    await settle();
    // the restore's answer came, and changed nothing
    expect(picker.loaded).toEqual(['user player-c']);
    expect(picker.taken).toEqual([0]);
    expect(chip()).toBe('player-c');
    expect(loadingRow()).toBe(false);
    expect(failure()).toEqual([]);
    expect(JSON.parse(made.control.storage().tpg_selection_k)).toEqual(storedPlayer('player-c'));
    picker.dispose();
  });
});

describe('two opens in one task', () => {
  it('ask for the players once: the second open comes before the first one’s loading mark shows', async () => {
    const made = createMockServices();
    let asked = 0;
    const services: Services = {
      ...made.services,
      sources: {
        ...made.services.sources,
        fetchPlayers: (force) => {
          asked++;
          return made.services.sources.fetchPlayers(force);
        },
      },
    };
    const picker = page(services);
    await settle();
    const field = [...document.querySelectorAll('input')].find((input) => input.placeholder === 'Search players, community & files…');
    // a focus, and another before Solid has flushed the first one's writes
    field?.dispatchEvent(new FocusEvent('focus'));
    field?.dispatchEvent(new FocusEvent('focus'));
    await settle();
    expect(asked).toBe(1);
    // the list came, so a later open asks for nothing more
    field?.dispatchEvent(new FocusEvent('focus'));
    await settle();
    expect(asked).toBe(1);
    picker.dispose();
  });
});

describe('on a phone: the overlay’s field has the focus when the tap is over', () => {
  const all = cases(kit);
  const the = (id: string) => {
    const c = all.find((x) => x.id === id);
    if (!c) throw new Error(`no case "${id}"`);
    return c;
  };
  /** A case with its step at `index` followed, in the same task, by `look`: nothing has flushed since the step's event. */
  const lookingAfter = (c: Case, index: number, look: () => void): Case => {
    if (!c.steps?.[index]) throw new Error(`"${c.id}" has no step ${index + 1}`);
    return {
      ...c,
      steps: c.steps.map((s, i) =>
        i === index
          ? {
              name: s.name,
              act: (log) => {
                const done = s.act(log);
                look();
                return done;
              },
            }
          : s,
      ),
    };
  };
  /** What has the focus: a field of the phone overlay, by its placeholder, with what is selected in it. */
  const focused = () => {
    const e = document.activeElement as HTMLInputElement | null;
    if (!e || e.tagName !== 'INPUT') return `${e?.tagName.toLowerCase() ?? 'nothing'} has the focus`;
    const where = e.closest('.z-\\[9999\\]') ? 'the overlay’s field' : 'a field outside the overlay';
    return `${where} "${e.placeholder}", selected ${JSON.stringify(e.value.slice(e.selectionStart ?? 0, e.selectionEnd ?? 0))}`;
  };

  it.each([
    [
      'a tap on the tap target',
      'DataSourcePicker phone: the overlay, a search, a row',
      0,
      'the overlay’s field "Search players, community & files…", selected ""',
    ],
    [
      'a second tap, after backing out',
      'DataSourcePicker phone: the overlay, a search, a row',
      3,
      'the overlay’s field "Search players, community & files…", selected ""',
    ],
    [
      'Enter on the tap target',
      'DataSourcePicker phone: keys on the tap target, the upload buttons',
      1,
      'the overlay’s field "Search players, community & files…", selected ""',
    ],
    [
      'a tap on the chip, the dataset’s name selected',
      'DataSourcePicker phone: a restored chip, changed and cleared',
      0,
      'the overlay’s field "Search players, community & files…", selected "player-a"',
    ],
  ])('%s', async (_what, id, step, want) => {
    let got = '';
    await play(lookingAfter(the(id), step, () => void (got = focused())));
    expect(got).toBe(want);
  });
});
