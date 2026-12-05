// The widgets' nine internal links ask `services.link` (D45's amendment). The mock's link gives the
// paths the goldens hold, so the goldens can't tell a path asked for from one written in. These cases
// can.
//
// Each link's case from the equivalence cases is played up to the step that follows the link,
// three times, with three links in place of the mock's:
// - the mock's own (the recorded paths): where the link is, and what the page reads;
// - one that answers every target with a path of its own: each anchor goes there, asked for the
//   link's target with the same id, and no anchor holds the recorded path;
// - one that answers null (the site doesn't ship that tool): the page reads the same, word for word,
//   with no anchor for the link; a row or a card stays a div with the link's class, style and title.
import { loadGeocoder, setGeocoderPlatform } from '@tpg-kit/geocoder';
import { setUiPlatform } from '@tpg-kit/ui';
import type { JSX } from '@solidjs/web';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { CLOCK, cases as cardCases } from './cards.cases.test-utils';
import { kit as cardKit } from './cards.kit.test-utils';
import { cases as datasetCases } from './datasets.cases.test-utils';
import { kit as datasetKit } from './datasets.kit.test-utils';
import { cases as sourceCases } from './datasources.cases.test-utils';
import { kit as sourceKit } from './datasources.kit.test-utils';
import { $$, type Case, play } from './equiv.test-utils';
import { DATA_URL, geodataFetch } from './geodata.test-utils';
import { ServicesProvider, type Services } from './index';

type Link = Services['link'];
/** The link the cases' services have: each run sets it. */
let current: Link | null = null;
/** Every call to a link other than the mock's: [target, params]. */
let asked: [string, Record<string, string | number> | undefined][] = [];

const provide = (p: { services: Services; children: JSX.Element }) => (
  <ServicesProvider services={current ? { ...p.services, link: current } : p.services}>{p.children}</ServicesProvider>
);
const all = [
  ...cardCases({ ...cardKit, Provide: provide }),
  ...sourceCases({ ...sourceKit, Provide: provide }),
  ...datasetCases({ ...datasetKit, Provide: provide }),
];

/** A path of the test's own for any target: /elsewhere/<target>[/<id>]. */
const elsewhere: Link = (target, params) => {
  asked.push([target, params]);
  return `/elsewhere/${target}${params?.id === undefined ? '' : `/${params.id}`}`;
};
const nowhere: Link = (target, params) => {
  asked.push([target, params]);
  return null;
};

interface Spec {
  /** The component and where its link was. */
  what: string;
  /** The case that shows the link, and the step that follows it (played up to it). */
  case: string;
  stop?: string;
  target: string;
  /** The recorded path; for a route with the id, the part before it. */
  old: string;
  takesId: boolean;
  /** How many anchors the link makes in the case. */
  count: number;
  /** A row or a card: without the link, a div. */
  block?: boolean;
}

const SPECS: Spec[] = [
  {
    what: 'DataSourcePicker.tsx:783',
    case: 'DataSourcePicker tracker: nothing imported, nothing else',
    stop: 'go to import',
    target: 'tracker:settings',
    old: '/tracker/settings',
    takesId: false,
    count: 1,
  },
  {
    what: 'UserSearch.tsx:289',
    case: 'UserSearch: nothing imported',
    stop: 'go to import',
    target: 'tracker:settings',
    old: '/tracker/settings',
    takesId: false,
    count: 1,
  },
  {
    what: 'DatasetsPlayers.tsx:426',
    case: 'DatasetsPlayers search: nothing imported, the hint links to the import',
    stop: 'the link',
    target: 'tracker:settings',
    old: '/tracker/settings',
    takesId: false,
    count: 1,
  },
  {
    what: 'CommunityCsvCard.tsx:99',
    case: 'CommunityCsvCard: the Details link',
    stop: 'Details',
    target: 'csv:community',
    old: '/csv/community/',
    takesId: true,
    count: 1,
  },
  {
    what: 'PublishFromEditorPicker.tsx:93',
    case: 'PublishFromEditorPicker: no datasets yet, and the editor link',
    stop: 'Open the editor',
    target: 'csv:editor',
    old: '/csv/editor',
    takesId: false,
    count: 1,
  },
  {
    what: 'GameCard.tsx:106 (through OverviewCard, :93)',
    case: 'GameCard: a game with a live round',
    stop: 'follow it',
    target: 'games:game',
    old: '/games/',
    takesId: true,
    count: 1,
    block: true,
  },
  {
    what: 'RoundLeaderboard.tsx:37',
    case: 'RoundLeaderboard: a scored round',
    stop: 'follow the second',
    target: 'games:player',
    old: '/games/players/',
    takesId: true,
    count: 5,
    block: true,
  },
  // StandingsTable's two (:27 the podium, :86 the rows): the case shows both.
  {
    what: 'StandingsTable.tsx:27 and :86',
    case: 'StandingsTable: a row links to the player',
    stop: 'follow the fourth',
    target: 'games:player',
    old: '/games/players/',
    takesId: true,
    count: 5,
    block: true,
  },
];

interface Anchor {
  tag: string;
  href: string;
  /** Its class without the router's own (inactive, active). */
  cls: string;
  style: string | null;
  title: string | null;
  text: string;
}
interface Seen {
  text: string;
  anchors: Anchor[];
  /** Every element but the anchors. */
  others: Anchor[];
}

const own = (e: Element) => [...e.classList].filter((c) => c !== 'inactive' && c !== 'active').join(' ');
const describeEl = (e: Element): Anchor => ({
  tag: e.tagName.toLowerCase(),
  href: e.getAttribute('href') ?? '',
  cls: own(e),
  style: e.getAttribute('style'),
  title: e.getAttribute('title'),
  text: e.textContent ?? '',
});

/** Plays the spec's case up to its link with `link` (null: the mock's), and looks at the page there. */
async function look(spec: Spec, link: Link | null): Promise<Seen> {
  const c = all.find((x) => x.id === spec.case) as Case;
  expect(c, spec.case).toBeDefined();
  const until = spec.stop === undefined ? (c.steps ?? []).length : (c.steps ?? []).findIndex((s) => s.name === spec.stop);
  expect(until, `${spec.case}: its step ${spec.stop}`).toBeGreaterThanOrEqual(0);
  let seen: Seen | null = null;
  current = link;
  asked = [];
  try {
    await play({
      ...c,
      steps: [
        ...(c.steps ?? []).slice(0, until),
        {
          name: 'look',
          act: () => {
            seen = { text: document.body.textContent ?? '', anchors: $$('a').map(describeEl), others: $$('body *:not(a)').map(describeEl) };
          },
        },
      ],
    });
  } finally {
    current = null;
  }
  expect(seen).not.toBeNull();
  return seen as unknown as Seen;
}

const isLink = (spec: Spec) => (a: Anchor) => (spec.takesId ? a.href.startsWith(spec.old) && a.href.length > spec.old.length : a.href === spec.old);

beforeAll(async () => {
  setGeocoderPlatform({ baseUrl: DATA_URL, fetch: geodataFetch() });
  expect(await loadGeocoder()).toBe(true);
  setUiPlatform({ storage: localStorage });
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(CLOCK);
});
afterAll(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  setUiPlatform(null);
  setGeocoderPlatform(null);
});

describe('the nine internal links ask services.link (D45’s amendment)', () => {
  it('cover the nine: three to the tracker import, the community CSV, the editor, a game, and three to a player', () => {
    expect(SPECS.map((s) => s.target)).toEqual([
      'tracker:settings',
      'tracker:settings',
      'tracker:settings',
      'csv:community',
      'csv:editor',
      'games:game',
      'games:player',
      'games:player',
    ]);
  });

  for (const spec of SPECS)
    describe(`${spec.what} → ${spec.target}`, () => {
      let mock: Seen;
      let links: Anchor[];
      beforeAll(async () => {
        mock = await look(spec, null);
        links = mock.anchors.filter(isLink(spec));
      });

      it('with the mock’s link: the recorded path, as the golden has it', () => {
        expect(links.length).toBe(spec.count);
        for (const a of links) expect(a.text.trim()).not.toBe('');
      });

      it('with a link of its own: each anchor goes where link() said, for the same id, and none holds the recorded path', async () => {
        const seen = await look(spec, elsewhere);
        const want = links.map((a) => `/elsewhere/${spec.target}${spec.takesId ? `/${a.href.slice(spec.old.length)}` : ''}`);
        expect(seen.anchors.filter((a) => a.href.startsWith('/elsewhere/')).map((a) => a.href)).toEqual(want);
        expect(seen.anchors.filter(isLink(spec))).toEqual([]);
        // asked for the link's target only, with the id alone (or nothing) as its parameters
        expect(asked.length).toBeGreaterThan(0);
        for (const [target, params] of asked) {
          expect(target).toBe(spec.target);
          if (spec.takesId) expect(Object.keys(params ?? {})).toEqual(['id']);
          else expect(params).toBeUndefined();
        }
        // everything else on the page as it was
        expect(seen.text).toBe(mock.text);
        expect(seen.anchors.filter((a) => !a.href.startsWith('/elsewhere/'))).toEqual(mock.anchors.filter((a) => !isLink(spec)(a)));
      });

      it('with link() null: the same words, no anchor for it', async () => {
        const seen = await look(spec, nowhere);
        expect(asked.length).toBeGreaterThan(0);
        expect(seen.text).toBe(mock.text);
        for (const a of links) expect(seen.text).toContain(a.text);
        // the other anchors are still there, and the link's are gone
        expect(seen.anchors).toEqual(mock.anchors.filter((a) => !isLink(spec)(a)));
        if (spec.block) {
          // a row or a card keeps its element, as a div with the link's class, style and title
          const kept = seen.others.filter((d) => links.some((a) => a.cls === d.cls));
          expect(kept.map((d) => d.tag)).toEqual(links.map(() => 'div'));
          expect(kept.map((d) => [d.cls, d.style, d.title, d.text])).toEqual(links.map((a) => [a.cls, a.style, a.title, a.text]));
        } else {
          // a link in a sentence or a button: its text alone, no element of its own with its class
          for (const a of links) expect(seen.others.filter((d) => d.cls === a.cls)).toEqual([]);
        }
      });
    });
});
