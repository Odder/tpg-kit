// What the Connections page does that its golden can't show: state that starts over when what it
// follows changes, and only then. Each test plays the page as connections.equivalence.test.tsx does
// (the same world, probes and mocks) and reads the one thing it is about:
// - a pin is dropped when everyone is numbered anew (an alias change);
// - the analysis tabs look at the island of the player explored;
// - a hover ends when the tab changes under it;
// - the connector taken out ends with its ranking (a new radius), and the network focuses on a
//   connector when it is taken out, not again when only who it strands is worked out anew;
// - the chains' list follows the chain on show onto its second page;
// - a new hop shows no place name until its own lookup answers, not the last hop's. On the page a
//   hop's line has no hop for a flush between two (the chain's hops start over with the chain), and
//   its lookup answers that at once, so the line is also handed one hop straight after another;
// - the minimum's field shows what is typed, then the value the page took, also when that is the
//   value it already had (a DOM golden records no field's value).
import { render } from '@solidjs/web';
import { buildIndex, type ImportRow } from '@tpg-kit/tracker';
import { createSignal, flush } from 'solid-js';
import { describe, expect, it, vi } from 'vitest';
import { pinDefaultLocale } from '../../../packages/explorer/src/golden.test-utils';
import { type Case, click, type Log, play, type Step, typeInto } from '../../../tooling/vitest/equiv.test-utils';
import { button, find, now, pageCase, step, titled } from './cases.test-utils';
import { ALIASES, INDEX, LOCALS } from './connections.cases.test-utils';
import { onTheTestSite, portKit } from './equivalence.test-utils';
import type { Connections } from './connections/state';
import { install, newDraws, setUnit, type Setup, settle, type World } from './tracker.world.test-utils';

/** Where two players met, by name: the world's lookup, held while a test says so. */
const naming = vi.hoisted(() => ({ held: false, waiting: [] as (() => void)[] }));
vi.mock('@tpg-kit/shell/tracker', async () => (await import('./tracker.mocks.test-utils')).trackerMock());
vi.mock('@tpg-kit/shell/settings', async () => (await import('./tracker.mocks.test-utils')).settingsMock());
vi.mock('@tpg-kit/shell/sources', async () => (await import('./tracker.mocks.test-utils')).sourcesMock());
vi.mock('@tpg-kit/import', async (o) => {
  const mock = await (await import('./tracker.mocks.test-utils')).importMock(await o());
  return {
    ...mock,
    identifyLocation: async (lat: number, lng: number) => {
      if (naming.held) await new Promise<void>((done) => naming.waiting.push(done));
      return mock.identifyLocation(lat, lng);
    },
  };
});
vi.mock('@tpg-kit/widgets', async (o) => (await import('./tracker.mocks.test-utils')).widgetsMock(await o()));
vi.mock('maplibre-gl', async () => (await import('./tracker.mocks.test-utils')).maplibreMock());
vi.mock('@tpg-kit/map', async (o) => (await import('./tracker.mocks.test-utils')).mapMock(await o()));

const unpin = pinDefaultLocale();
const { default: TrackerConnections } = await import('./TrackerConnections');
const { HopDetail } = await import('./connections/PathPanel');
const { ConnectionsContext } = await import('./connections/state');
const kit = portKit({ TrackerConnections });
onTheTestSite({ unpin, proximity: false });

const page = (url: string, steps: (world: () => World) => Step[], setup: Setup = {}): Case =>
  pageCase(kit, 'TrackerConnections', url, { url, connections: true, aliases: ALIASES, locals: LOCALS, index: INDEX, ...setup }, steps);
/** A step that logs what `read` says, as `<name>: <what>`. */
const note = (name: string, read: () => string): Step => ({ name, act: (log: Log) => log(`${name}: ${read()}`) });
const notes = (log: string[]) => log.filter((l) => /^[^:]+: /.test(l) && !l.startsWith('map: ') && !l.startsWith('location '));

const words = (e: Element | null | undefined) => (e?.textContent ?? '').replace(/\s+/g, ' ').trim();
const card = (title: string) => find('h3', title).closest('div.-mx-4') as HTMLElement;
const hasCard = (prefix: string) => [...document.querySelectorAll('h3')].some((h) => words(h).startsWith(prefix));
const pickers = () => [...document.querySelectorAll<HTMLInputElement>('input[placeholder="Search a player…"]')];
/** Type into the first empty end's search, then take the row with this label. */
const choose = (typed: string, label: string): Step[] => [
  now(`type "${typed}"`, () => {
    const input = pickers()[0];
    click(input);
    flush();
    typeInto(input, typed);
  }),
  step(`take ${label}`, () => click(find('div.group div.text-sm', label).closest('div.group'))),
];
const tab = (label: string) => step(`the ${label} tab`, () => click(button(label)));

describe('the radius, for someone who picked miles', () => {
  it('has round presets and steps in feet and miles, kept exactly in metres', async () => {
    setUnit('miles');
    try {
      const shown = () => words(card('Crossed paths within').querySelector('.text-2xl'));
      const kept = () => `${shown()} = ${localStorage.getItem('tpg_connections_within')}`;
      const slide = (to: string) =>
        step(`the slider at ${to}`, () => typeInto(card('Crossed paths within').querySelector('input[type="range"]') as HTMLElement, to));
      const run = await play(
        page('/tracker/connections', () => [
          note('at first', shown),
          note('presets', () => [...card('Crossed paths within').querySelectorAll('button')].map(words).join(', ')),
          step('300 ft', () => click(button('300 ft'))),
          note('a preset', kept),
          step('3 mi', () => click(button('3 mi'))),
          note('a long one', kept),
          slide('400'),
          note('the slider low', shown),
          slide('900'),
          note('the slider high', shown),
        ]),
      );
      expect(notes(run.log)).toEqual([
        'at first: 328 ft',
        'presets: 30 ft, 150 ft, 300 ft, 1,000 ft, 1 mi, 3 mi',
        'a preset: 300 ft = 91.44',
        'a long one: 3 mi = 4828.03',
        'the slider low: 340 ft',
        'the slider high: 2.9 mi',
      ]);
      expect(run.frames.map((f) => f.dom.replace(/ d="[^"]*"/g, '')).join('\n')).not.toMatch(/\d ?(km|m)(?!\w)/);
    } finally {
      setUnit('km');
    }
  });
});

describe('the Connections page starts over what follows something, and only then', () => {
  it('drops a pin when everyone is numbered anew', async () => {
    const { log } = await play(
      page('/tracker/connections', (world) => [
        ...choose('player-m', 'Player-M'),
        step('the furthest away: Player-I', () => click(find('button', 'Player-I', { within: card("Player-M's ripple") }))),
        step('pin Player-E at hop 5', () => click(titled('1 chains go through Player-E here'))),
        note('pinned', () => String(document.querySelectorAll('button[title="Unpin"]').length)),
        // A new alias map, the same aliases: the people are made anew, numbered as before.
        step('the aliases change', () => world().changeAliases((a) => ({ ...a }))),
        note('after', () => String(document.querySelectorAll('button[title="Unpin"]').length)),
        note('the chain', () => words(find('span', 'Chain', { prefix: true }))),
      ]),
    );
    // A pin shows twice: its chip at the hop, and the button beside the person in the chain.
    expect(notes(log)).toEqual(['pinned: 2', 'after: 0', 'the chain: Chain 1 of 2']);
  });

  it('looks at the island of the player explored on the analysis tabs', async () => {
    const island = () => {
      const s = card('Furthest apart').querySelector('select') as HTMLSelectElement;
      return `${s.value} (${s.selectedOptions[0]?.textContent})`;
    };
    const { log } = await play(
      page('/tracker/connections', () => [
        tab('Longest'),
        note('nobody explored', island),
        tab('Path'),
        ...choose('player-p', 'Player-P'),
        tab('Longest'),
        note('Player-P explored', island),
      ]),
    );
    const [before, after] = notes(log);
    expect(before).toMatch(/^nobody explored: 0 /);
    expect(after).toMatch(/^Player-P explored: 1 /);
  });

  it('ends a hover when the tab changes under it', async () => {
    const { log } = await play(
      page('/tracker/connections', () => [
        ...choose('player-g', 'Player-G'),
        step('hover their first contact', () => document.querySelector('button[title^="Chain to "]')?.dispatchEvent(new MouseEvent('mouseenter'))),
        note('hovered', () => 'look'),
        // The tab changes with the pointer still on the chip, which goes with the tab.
        tab('Islands'),
        note('on the Islands tab', () => 'look'),
      ]),
    );
    // The hover layer's data as last set before each look: whether it rings anyone.
    let rings = 'never set';
    const seen: string[] = [];
    for (const line of log) {
      const set = /^map: source connections-hover\S*\.setData (.*)$/.exec(line);
      if (set) rings = set[1].includes('"features":[]') ? 'nobody' : 'someone';
      else if (line.endsWith(': look')) seen.push(`${line.slice(0, -': look'.length)}: ${rings}`);
    }
    expect(seen).toEqual(['hovered: someone', 'on the Islands tab: nobody']);
  });

  it('ends the connector taken out with its ranking: a new radius ranks anew', async () => {
    const taken = () => `${document.querySelectorAll('button.bg-white\\/10').length} marked, ${hasCard('Without ') ? 'a' : 'no'} card on them`;
    const { log } = await play(
      page('/tracker/connections', () => [
        tab('Connectors'),
        step('the top connector', () => click(card('Key connectors').querySelectorAll('button')[0]!)),
        note('taken out', taken),
        step('500 m', () => click(button('500 m'))),
        note('ranked at 500 m', () => (hasCard('Key connectors') ? taken() : 'no ranking')),
      ]),
    );
    expect(notes(log)).toEqual(['taken out: 1 marked, a card on them', 'ranked at 500 m: 0 marked, no card on them']);
  });

  it('focuses the network on a connector as it is taken out, not again when only who it strands is worked out anew', async () => {
    /** The network's camera in its last draw: its second setTransform call, the world's. */
    const camera = () => {
      const draws = newDraws();
      const ops = draws[draws.length - 1]?.ops ?? [];
      return ops.filter((o) => o.startsWith('setTransform '))[1] ?? 'no draw';
    };
    // A radius changed on the Path tab keeps the connector taken out (its ranking isn't asked for
    // off its tab), and who it strands is worked out again for the new links. The network lays the
    // new links out following everyone, as it does with no connector taken out.
    const run = async (take: boolean) => {
      const { log } = await play(
        page('/tracker/connections', () => [
          step('the network', () => click(button('Network'))),
          tab('Connectors'),
          ...(take ? [step('the top connector', () => click(card('Key connectors').querySelectorAll('button')[0]!))] : []),
          tab('Path'),
          { name: 'drawn so far', act: () => void newDraws() },
          step('500 m', () => click(button('500 m'))),
          note('camera', camera),
        ]),
      );
      return notes(log);
    };
    const none = await run(false);
    expect(none[0]).toMatch(/^camera: setTransform /);
    expect(await run(true)).toEqual(none);
  });

  it('pages the chains to the one on show', async () => {
    // Player-A met each of eleven players at a spot of their own, and each of them met Player-C at
    // another: eleven chains of two hops between Player-A and Player-C, a page of ten and one more.
    const { log } = await play(
      page(
        '/tracker/connections?min=1&from=player-a&to=player-c',
        () => [
          note('opens on', () => words(find('span', 'Chain', { prefix: true }))),
          ...Array.from({ length: 10 }, (_, k) => step(`the next chain, ${k + 2}`, () => click(titled('Next chain')))),
          note('the eleventh', () => words(find('span', 'Chain', { prefix: true }))),
          note('the list', () => {
            const list = card('All 11 chains');
            const pager = [...list.querySelectorAll('span.tabular-nums')].map(words).find((t) => / of /.test(t));
            const marked = [...list.querySelectorAll('div.mt-3 > button.bg-white\\/10')].map((b) => words(b.firstElementChild));
            return `${pager}; marked ${marked.join(', ') || 'none'}`;
          }),
        ],
        { index: ELEVEN, aliases: {} },
      ),
    );
    expect(notes(log)).toEqual(['opens on: Chain 1 of 11', 'the eleventh: Chain 11 of 11', 'the list: 11–11 of 11; marked 11']);
  });

  it('names a new hop only once its own lookup answers, never with the last hop’s place', async () => {
    /** The first hop's line: how far apart, and where (after " · ") once named. */
    const firstHop = () => words(document.querySelector('button[title="Show on the map"]'));
    const { log } = await play(
      page('/tracker/connections', () => [
        ...choose('player-m', 'Player-M'),
        step('the furthest away: Player-I', () => click(find('button', 'Player-I', { within: card("Player-M's ripple") }))),
        note('named', firstHop),
        step('the next chain, its places still being looked up', () => {
          naming.held = true;
          click(titled('Next chain'));
        }),
        note('looking up', firstHop),
        step('the lookups answer', () => {
          naming.held = false;
          for (const done of naming.waiting.splice(0)) done();
        }),
        note('answered', firstHop),
      ]),
    );
    const [named, waiting, answered] = notes(log);
    expect(named).toMatch(/^named: \S.* apart · \S/);
    expect(waiting).toMatch(/^looking up: \S.* apart$/);
    expect(answered).toMatch(/^answered: \S.* apart · \S/);
  });

  it('a hop’s line handed a new hop straight after another names it only once its own lookup answers', async () => {
    const { restore } = install({ connections: true }, () => {});
    const hop = (lat: number, lng: number) => ({
      a: 0,
      b: 1,
      meters: 5,
      at: [
        { lat, lng, rounds: ['Game A 1 1'] },
        { lat, lng, rounds: ['Game A 1 2'] },
      ],
      more: 0,
    });
    // Two meeting places of the page's cases that the made-up lookup names.
    const [shown, show] = createSignal(hop(19.4326, -99.1332));
    const root = document.createElement('div');
    document.body.append(root);
    const theirs = { setFlyTo: () => {} } as unknown as Connections;
    const dispose = render(
      () => (
        <ConnectionsContext value={theirs}>
          <HopDetail hop={shown()} />
        </ConnectionsContext>
      ),
      root,
    );
    const line = () => words(root.querySelector('button[title="Show on the map"]'));
    try {
      await settle();
      const first = line();
      expect(first).toMatch(/^5 m apart · \S/);
      naming.held = true;
      show(hop(52.52, 13.405));
      await settle();
      expect(line()).toBe('5 m apart');
      naming.held = false;
      for (const done of naming.waiting.splice(0)) done();
      await settle();
      expect(line()).toMatch(/^5 m apart · \S/);
      expect(line()).not.toBe(first);
    } finally {
      dispose();
      root.remove();
      restore();
    }
  });

  it('shows what is typed in the minimum, then the value it took, also the value it had', async () => {
    const field = () => (document.querySelector('input[type="number"]') as HTMLInputElement).value;
    const { log } = await play(
      page('/tracker/connections?min=1', () => [
        note('opens at', field),
        now('type 0', () => typeInto(document.querySelector('input[type="number"]'), '0')),
        note('typed', field),
        step('a pause', () => {}),
        note('taken', field),
        now('type 7', () => typeInto(document.querySelector('input[type="number"]'), '7')),
        note('typed again', field),
        step('another pause', () => {}),
        note('taken again', field),
      ]),
    );
    // Under the least there is, 0 is taken as 1: the minimum it had, so the field must be set back.
    expect(notes(log)).toEqual(['opens at: 1', 'typed: 0', 'taken: 1', 'typed again: 7', 'taken again: 7']);
  });
});

// ─── eleven chains ───

const PER_M = 1 / 111_320;
/** Player-A at eleven spots, Player-B1 … Player-B11 each at one of them and at one of eleven more, where Player-C is. */
const ELEVEN = buildIndex(
  (() => {
    const rows: ImportRow[] = [];
    let round = 0;
    const at = (username: string, lat: number, lng: number) =>
      rows.push({
        game: 'Game A',
        season: '1',
        round: String((round++ % 8) + 1),
        type: 'guess',
        username,
        lat,
        lng,
        distance: '',
        rank: '',
        source_mid: 'mid-a',
        discord_server: 'SERVER-A',
      });
    for (let i = 1; i <= 11; i++) {
      const [north, south] = [
        { lat: 10 + 3 * i, lng: 20 + 7 * i },
        { lat: -10 - 3 * i, lng: -20 - 7 * i },
      ];
      at('Player-A', north.lat, north.lng);
      at(`Player-B${i}`, north.lat + 5 * PER_M, north.lng);
      at(`Player-B${i}`, south.lat, south.lng);
      at('Player-C', south.lat + 5 * PER_M, south.lng);
    }
    return rows;
  })(),
);
