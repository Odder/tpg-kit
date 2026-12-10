// The Connections and Aliases pages with Solid's attribution engine on: no Solid diagnostic.
//
// The engine reports what only a running graph shows (an effect that runs again for its own write,
// state an effect writes a flush after what it follows, a list whose rows are built again for the same
// records). The dev server switches it on in a browser and vitest doesn't, so this file switches it on
// itself, before the pages load, and plays the cases that drew a diagnostic (set up as
// connections.equivalence.test.tsx and aliases.equivalence.test.tsx set them up). What it found here,
// and what a revert brings back:
//
// - Connections' link: an effect took the link's view and players up and followed `opened`, which it
//   set itself, so it ran a second time for that (EFFECT_WRITES_OWN_SOURCE, in every case); opened
//   before the data, it wrote them a flush after the people (EFFECT_RELAY_TEAR,
//   connections.link.test.tsx). There is no such effect now: the link is where the page's state
//   starts, and the URL is written only once there are people, so the page's start isn't written over
//   the link's players;
// - Connections' key connectors: the engine's first word, that it has started, was written into the
//   ranking from inside the effect that asked (on this thread, with no Worker), so the tab was drawn
//   twice for one new island (EFFECT_RELAY_TEAR). Only a ranking is kept;
// - the chain explorer's people at a hop, and the Aliases page's groups: each list is made anew at
//   every change and kept a row by its object (UNSTABLE_LIST_IDENTITY). A chip is kept by its person,
//   a chain's row by its rank, a group and a suggestion by their primary handle.
//
// The lists have a test on the rows themselves: the engine speaks only when most of a list's new rows
// equal the old ones field for field, and the rows staying is the thing itself.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { pinDefaultLocale } from '../../../packages/explorer/src/golden.test-utils';
import { type Case, fromGoldens, type Goldens, play } from '../../../tooling/vitest/equiv.test-utils';
import connectionsGoldens from './__fixtures__/connections-goldens.json';
import { cases as aliasCases } from './aliases.cases.test-utils';
import { grouped } from './cases.test-utils';
import { cases as connectionCases } from './connections.cases.test-utils';
import { onTheTestSite, portKit } from './equivalence.test-utils';

vi.mock('@tpg-kit/shell/tracker', async () => (await import('./tracker.mocks.test-utils')).trackerMock());
vi.mock('@tpg-kit/shell/settings', async () => (await import('./tracker.mocks.test-utils')).settingsMock());
vi.mock('@tpg-kit/shell/sources', async () => (await import('./tracker.mocks.test-utils')).sourcesMock());
vi.mock('@tpg-kit/import', async (o) => (await import('./tracker.mocks.test-utils')).importMock(await o()));
vi.mock('@tpg-kit/widgets', async (o) => (await import('./tracker.mocks.test-utils')).widgetsMock(await o()));
vi.mock('maplibre-gl', async () => (await import('./tracker.mocks.test-utils')).maplibreMock());
vi.mock('@tpg-kit/map', async (o) => (await import('./tracker.mocks.test-utils')).mapMock(await o()));

const unpin = pinDefaultLocale();
// The engine, as the dev server's plugin has it in a browser: no log of every re-run and no cost
// checks. What it finds arrives as diagnostics on console.warn. Then the pages.
(await import('solid-js/attribution')).attribution.enable({ log: false, checks: false });
const { default: TrackerConnections } = await import('./TrackerConnections');
const { default: TrackerAliases } = await import('./TrackerAliases');
const connections = connectionCases(portKit({ TrackerConnections }));
const aliases = aliasCases(portKit({ TrackerAliases }));
onTheTestSite({ unpin, proximity: false });

const the = (all: Case[], id: string) => {
  const c = all.find((x) => x.id === id);
  if (!c) throw new Error(`no case "${id}"`);
  return c;
};

/**
 * What the console said since the test began, and Solid's diagnostics in it: an entry that starts with a
 * code in capitals, in brackets. The first entry of a code carries, on lines of its own, where to read
 * about it, so an entry is judged by its first line; said alone, those lines are no diagnostic.
 */
let said: string[] = [];
const isDiagnostic = (line: string) => /\[[A-Z][A-Z_]{7,}\]/.test(line) && !/^\[[A-Z_]+\] (what it means|agent repair guide|deeper evidence)/.test(line);
/** Where Solid says an entry is: its "at" line, without the test server's address. */
const where = (entry: string) => /\n\s+at (?:https?:\/\/[^/]+\/)?(\S+)/.exec(entry)?.[1] ?? 'nowhere it names';
const diagnostics = () =>
  said.filter((entry) => isDiagnostic(entry.split('\n')[0])).map((entry) => `${entry.split('\n')[0].slice(0, 110)}… at ${where(entry)}`);

beforeEach(() => {
  said = [];
  for (const level of ['warn', 'error'] as const)
    vi.spyOn(console, level).mockImplementation((...args: unknown[]) => void said.push(args.map(String).join(' ')));
});
afterEach(() => {
  vi.restoreAllMocks();
});

/** A case with one of its steps wrapped: `look` runs the step and looks before and after it. */
const around = (c: Case, name: string, look: (act: () => Promise<void>) => Promise<void>): Case => {
  if (!c.steps?.some((s) => s.name === name)) throw new Error(`"${c.id}" has no step "${name}"`);
  return { ...c, steps: c.steps.map((s) => (s.name === name ? { name, act: (log) => look(async () => void (await s.act(log))) } : s)) };
};

const EVERYONE = 'everyone at 100 m: the continent, the islands and the loners, and the path tab';
const PATH = 'a path: from one player, their ripple, then a chain to the furthest; every chain, pins, paging, swap, Surprise me';
const LINK = 'a link with the radius, the minimum, both ends and a view: the page opens on it';
const LINK_OUT_OF_RANGE = 'a link out of range: the default radius and minimum; a view and a player that are not there are dropped';
const CONNECTORS = 'connectors: the ranking, one taken out, another island';

// Five of the page's cases: every case drew the link's diagnostic, so one that opens without a link
// and the two that open on one stand for them; the path's case drew the chips', the connectors' the
// ranking's. The page's engine client is one for the module, so they run in their recorded order.
describe('the Connections page, with Solid’s attribution on', () => {
  const played = [EVERYONE, PATH, LINK, LINK_OUT_OF_RANGE, CONNECTORS].map((id) => the(connections, id));
  /** The chain explorer's chips: a person at a hop, by the hop's place and the person's name. */
  const chips = () =>
    new Map(
      [...document.querySelectorAll('div.mt-2.space-y-2 > div')].flatMap((hop, k) =>
        [...hop.querySelectorAll('div.flex.flex-wrap > button')]
          .filter((b) => b.getAttribute('title') === 'Unpin' || b.getAttribute('title')?.endsWith(' here'))
          .map((b) => [`${k + 1}: ${b.firstChild?.textContent}`, b] as const),
      ),
    );
  /** The chain explorer's rows, one a chain of the page on show. */
  const chainRows = () => [...document.querySelectorAll('div.mt-3.pt-2.border-t > button')];

  for (const c of connections.filter((x) => played.includes(x)))
    it(`${c.id}: no Solid diagnostic`, async () => {
      if (c.id !== PATH) {
        const run = grouped(await play(c));
        // The link's players and its view are still what the page opens on, and what its URL keeps.
        if (c.id === LINK) {
          const located = (log: string[]) => log.filter((entry) => entry.startsWith('location '));
          expect(located(run.log)).toEqual(located(fromGoldens(connectionsGoldens as unknown as Goldens, LINK)?.log ?? []));
          expect(located(run.log)[0]).toBe('location /tracker/connections?within=500&min=5&from=player-o&to=player-j&view=islands');
        }
        expect(diagnostics()).toEqual([]);
        return;
      }
      // A pin leaves only the chains through that person: every hop's people and the page's chains are
      // listed anew. The nine chips are the elements they were, the one pinned among them, with the
      // focus on it; and of the two chains' rows, the one that is left is the row it was.
      let before = new Map<string, Element>();
      let after = new Map<string, Element>();
      let rowsBefore: Element[] = [];
      let rowsAfter: Element[] = [];
      let focusedAfter: Element | null = null;
      let titleAfter: string | null | undefined;
      const PINNED = '5: Player-E';
      await play(
        around(c, 'pin Player-E at hop 5', async (act) => {
          before = chips();
          rowsBefore = chainRows();
          (before.get(PINNED) as HTMLElement | undefined)?.focus();
          await act();
          after = chips();
          rowsAfter = chainRows();
          focusedAfter = document.activeElement;
          // Read now: the chip stays for the rest of the case, and the next step unpins it.
          titleAfter = after.get(PINNED)?.getAttribute('title');
        }),
      );
      expect(before.size).toBe(9);
      expect([...after.keys()]).toEqual([...before.keys()]);
      for (const [key, chip] of before) expect(after.get(key), key).toBe(chip);
      expect(titleAfter).toBe('Unpin');
      expect(focusedAfter).toBe(before.get(PINNED));
      expect(rowsBefore).toHaveLength(2);
      expect(rowsAfter).toHaveLength(1);
      expect(rowsAfter[0]).toBe(rowsBefore[0]);
      expect(diagnostics()).toEqual([]);
    });
});

describe('the Aliases page, with Solid’s attribution on', () => {
  /** The alias groups' cards, by the name at their head. */
  const groups = () =>
    new Map(
      [...document.querySelectorAll('div.space-y-3 > div.rounded-lg')].map(
        (card) => [card.querySelector('div.text-sm.font-medium')?.textContent ?? '', card] as const,
      ),
    );
  /** The suggestions' cards, by the name at their head (the words before the counts). */
  const suggestions = () =>
    new Map(
      [...document.querySelectorAll('div.mt-3.space-y-2 > div.rounded-lg')].map(
        (card) => [card.querySelector('div.text-sm.font-medium')?.firstChild?.textContent ?? '', card] as const,
      ),
    );

  it('draws no Solid diagnostic, and keeps its groups when an alias is removed: the same cards, the focus on the button it was on', async () => {
    const REMOVE = 'remove an alias, then a whole group';
    let before = new Map<string, Element>();
    let after = new Map<string, Element>();
    let focused: Element | null = null;
    let focusedAfter: Element | null = null;
    let aliasesBefore = 0;
    let aliasesAfter = 0;
    const removers = (card: Element | undefined) => [...(card?.querySelectorAll('button[title="Remove this alias"]') ?? [])];
    await play(
      around(the(aliases, REMOVE), 'remove player-golf from its group', async (act) => {
        before = groups();
        aliasesBefore = removers(before.get('player-echo')).length;
        // Another alias of the same group: its button must still be there, and focused, once this one is gone.
        (removers(before.get('player-echo'))[0] as HTMLElement | undefined)?.focus();
        focused = document.activeElement;
        await act();
        after = groups();
        aliasesAfter = removers(after.get('player-echo')).length;
        focusedAfter = document.activeElement;
      }),
    );
    expect(before.size).toBeGreaterThanOrEqual(3);
    expect([...after.keys()]).toEqual([...before.keys()]);
    for (const [name, card] of before) expect(after.get(name), name).toBe(card);
    // The change did land: the group has an alias fewer.
    expect(aliasesAfter).toBe(aliasesBefore - 1);
    expect(focused).not.toBe(document.body);
    expect(focusedAfter).toBe(focused);
    expect(diagnostics()).toEqual([]);
  });

  it('keeps its suggestions when a scan finds the same ones again: the same cards', async () => {
    const SCAN = 'scan: merge one, dismiss one, merge the rest, scan again';
    const c = the(aliases, SCAN);
    const [open, scan] = c.steps ?? [];
    let before = new Map<string, Element>();
    let after = new Map<string, Element>();
    let handlesBefore: Element[] = [];
    let handlesAfter: Element[] = [];
    /** The handles in the suggestions' cards. */
    const handles = () => [...document.querySelectorAll('div.mt-3.space-y-2 > div.rounded-lg span.rounded-full')];
    // The case's own first two steps (the page opens, a scan), then the scan once more.
    await play({
      ...c,
      steps: [
        open,
        scan,
        {
          name: 'scan again, nothing merged',
          act: async (log) => {
            before = suggestions();
            handlesBefore = handles();
            await scan.act(log);
            after = suggestions();
            handlesAfter = handles();
          },
        },
      ],
    });
    expect(before.size).toBeGreaterThanOrEqual(2);
    expect([...after.keys()]).toEqual([...before.keys()]);
    for (const [name, card] of before) expect(after.get(name), name).toBe(card);
    expect(handlesBefore.length).toBeGreaterThanOrEqual(4);
    expect(handlesAfter).toHaveLength(handlesBefore.length);
    for (const [i, handle] of handlesBefore.entries()) expect(handlesAfter[i], `handle ${i + 1}`).toBe(handle);
    expect(diagnostics()).toEqual([]);
  });
});
