// The link format, against its recording. Published links depend on it, so:
//   E1: every golden category (golden.test-utils.ts) gives the recorded digest: the same strings
//       for the same states, and the same states for the same strings, malformed and legacy ones
//       included;
//   E2: the analysisLinks option defaults to off, as the flag shipped: no options, `{}` and
//       `{ analysisLinks: false }` all give the flag-off links;
//   E3: the package's runtime exports are the link modules' exports, minus the browser half;
//   E4: readable cases, each value as recorded.

import { describe, expect, it } from 'vitest';
import { attempt, b64url, CATEGORIES, canon, digest, type GoldenApi, type LinkBuilders } from './golden.test-utils';
import * as links from './index';
import type { ToolLinkOptions, URLState } from './index';
import { digestGoldens } from '../../../tooling/vitest/digests.test-utils';

const golden = digestGoldens(import.meta.url);

/** The builders with the options passed as given. */
const withOptions = (options: ToolLinkOptions): LinkBuilders => ({
  toolPath: (s, shape) => links.toolPath(s, shape, options),
  roundTargetLink: (t) => links.roundTargetLink(t, options),
  roundFieldLink: (t, f) => links.roundFieldLink(t, f, options),
  rosterLink: (p) => links.rosterLink(p, options),
  playerDatasetLink: (n) => links.playerDatasetLink(n, options),
});

/** Every way of leaving the flag off: no options at all, an empty object, and false. */
const OFF: Record<string, LinkBuilders> = {
  'no options': {
    toolPath: (s, shape) => links.toolPath(s, shape),
    roundTargetLink: (t) => links.roundTargetLink(t),
    roundFieldLink: (t, f) => links.roundFieldLink(t, f),
    rosterLink: (p) => links.rosterLink(p),
    playerDatasetLink: (n) => links.playerDatasetLink(n),
  },
  '{}': withOptions({}),
  '{ analysisLinks: false }': withOptions({ analysisLinks: false }),
};
const ON = withOptions({ analysisLinks: true });

const api = (off: LinkBuilders): GoldenApi => ({ ...links, builders: (on) => (on ? ON : off) });

describe('the link format, against the recording', () => {
  it('pins every category', () => {
    golden.keys(
      CATEGORIES.map((c) => c.name),
      'PINNED',
    );
  });

  for (const c of CATEGORIES) {
    it(c.name, () => {
      golden.check(digest(canon(c.run(api(OFF['no options'])))), 'PINNED', c.name);
    });
  }
});

describe('the analysisLinks option defaults to off, as the flag shipped', () => {
  const category = CATEGORIES.find((c) => c.name === 'links, flag off');
  for (const [label, off] of Object.entries(OFF)) {
    it(`${label}: the flag-off links`, () => {
      golden.check(digest(canon(category?.run(api(off)))), 'PINNED', 'links, flag off');
    });
  }
});

describe('the exports', () => {
  it("are the link modules' runtime exports, minus the browser half", () => {
    // url-state.ts, tool-link.ts, deeplink.ts and url-utils.ts, less getShareableSections and
    // clearURLParams (not part of this package); plus url-sections.ts (ImportModal's, pinned by
    // url-sections.test.ts).
    expect(Object.keys(links).sort()).toEqual([
      'decodeURLPlayerNames',
      'decodeURLPlayers',
      'decodeURLState',
      'describeURLState',
      'encodeURLPlayerNames',
      'encodeURLPlayers',
      'encodeURLState',
      'hasURLState',
      'isImageUrl',
      'isUrl',
      'midToMyMapsUrl',
      'pickURLState',
      'playerDatasetLink',
      'rosterLink',
      'roundFieldLink',
      'roundTargetLink',
      'targetModeToUrlType',
      'toolPath',
      'urlTargetsToImportEntries',
      'urlTypeToTargetMode',
    ]);
  });
});

// ─── Readable cases: every expected value is as recorded ─────────────────────────────────────

const pl = (v: unknown) => `?pl=${b64url(JSON.stringify(v))}`;
const pn = (v: unknown) => `?pn=${b64url(JSON.stringify(v))}`;
const grid = () => {
  const out: number[][] = [];
  for (let la = 50; la <= 51.5; la += 0.5) for (let lo = 0; lo <= 1.5; lo += 0.5) out.push([la, lo]);
  return out;
};

const DECODE: [string, string, URLState | null, boolean][] = [
  [
    'no leading ?',
    't=P:51.5,-0.1;48.8,2.3',
    {
      targets: {
        type: 'p',
        entries: [
          [51.5, -0.1],
          [48.8, 2.3],
        ],
      },
    },
    true,
  ],
  [
    'simple points',
    '?t=P:51.5,-0.1;48.8,2.3',
    {
      targets: {
        type: 'p',
        entries: [
          [51.5, -0.1],
          [48.8, 2.3],
        ],
      },
    },
    true,
  ],
  ['simple points without a colon', '?t=P51.5,-0.1', { targets: { type: 'p', entries: [[51.5, -0.1]] } }, true],
  ['a simple line', '?t=L:1,2,3,4', { targets: { type: 'l', entries: [[1, 2, 3, 4]] } }, true],
  [
    'simple circles, a negative radius as 0',
    '?t=C:1,2,30;3,4,-5',
    {
      targets: {
        type: 'c',
        entries: [
          [1, 2, 30],
          [3, 4, 0],
        ],
      },
    },
    true,
  ],
  ['a simple circle needs its radius', '?t=C:1,2', null, true],
  ['hex and exponent numbers', '?t=P:0x10,1e1', { targets: { type: 'p', entries: [[16, 10]] } }, true],
  ['Infinity is skipped', '?t=P:Infinity,0;1,2', { targets: { type: 'p', entries: [[1, 2]] } }, true],
  ['out of range is skipped', '?t=P:91,0;1,2;0,181', { targets: { type: 'p', entries: [[1, 2]] } }, true],
  [
    'spaces and empty entries',
    '?t=P: 1 , 2 ;; 3,4 ;',
    {
      targets: {
        type: 'p',
        entries: [
          [1, 2],
          [3, 4],
        ],
      },
    },
    true,
  ],
  ['percent-encoded', '?t=P%3A1%2C2', { targets: { type: 'p', entries: [[1, 2]] } }, true],
  ['the first t wins', '?t=P:1,2&t=P:3,4', { targets: { type: 'p', entries: [[1, 2]] } }, true],
  ['every simple entry invalid', '?t=P:99,99;abc,def', null, true],
  ['a packed point', '?t=p:AAAAAAAAA', { targets: { type: 'p', entries: [[-90, -180]] } }, true],
  ['a packed circle', '?t=c:AAAAAAAAAAA', { targets: { type: 'c', entries: [[-90, -180, 0]] } }, true],
  ['a truncated packed point', '?t=p:AAAAAAAA', null, true],
  ['a truncated packed line', '?t=l:AAAAAAAAAAAAAAAAA', null, true],
  ['an unknown target type', '?t=x:abc', null, true],
  ['a target too short', '?t=p', null, true],
  ['an empty lattice', '?t=pL', null, true],
  ['a lattice header only', '?t=pLAA', null, true],
  ['a view', '?v=1,2,3', { view: { lat: 1, lng: 2, zoom: 3 } }, true],
  ['a view needs three numbers', '?v=1,2', null, true],
  ['empty view parts are zeros', '?v=,,', { view: { lat: 0, lng: 0, zoom: 0 } }, true],
  ['Infinity in a view', '?v=Infinity,1,2', { view: { lat: Number.POSITIVE_INFINITY, lng: 1, zoom: 2 } }, true],
  ['a word in a view', '?v=a,1,2', null, true],
  ['a fourth view number is ignored', '?v=1,2,3,4', { view: { lat: 1, lng: 2, zoom: 3 } }, true],
  ['a filter, inside', '?f=i:mid-a', { filter: { mode: 'i', mid: 'mid-a' } }, true],
  ['a filter, outside, with a colon in its id', '?f=o:a:b', { filter: { mode: 'o', mid: 'a:b' } }, true],
  ['an unknown filter mode', '?f=x:mid-a', null, true],
  ['an empty filter id', '?f=i:', null, true],
  ['a filter without a colon', '?f=i', null, true],
  ['an overlay', '?o=overlay-d', { overlay: { mid: 'overlay-d' } }, true],
  ['style and projection', '?m=dark&pr=globe', { style: 'dark', projection: 'globe' }, true],
  ['empty style and projection', '?m=&pr=', null, true],
  ['layers', '?l=points:1;paths:0;x:2;;', { layers: { points: true, paths: false } }, true],
  ['a layer without a value', '?l=a', null, true],
  ['scoring, closest', '?sc=c', { scoring: 'closest' }, true],
  ['scoring, midpoint', '?sc=m', { scoring: 'midpoint' }, true],
  ['scoring is case-sensitive', '?sc=M', null, true],
  ['empty', '', null, false],
  ['just a ?', '?', null, false],
  ['unknown params', '?foo=bar', null, false],
  ['empty params', '?&&', null, false],
  [
    'players: invalid points, empty and non-string names dropped',
    pl([
      [
        'player-a',
        [
          [1, 2],
          [95, 0],
        ],
      ],
      ['', [[1, 2]]],
      [7, [[3, 4]]],
    ]),
    { players: [{ name: 'player-a', points: [{ lat: 1, lng: 2 }] }] },
    true,
  ],
  ['players: none with a point', pl([['player-a', []]]), null, true],
  ['players: not an array', pl({ a: 1 }), null, true],
  [
    'players and scoring',
    `${pl([['player-c', [[1.5, 2.25]]]])}&sc=m`,
    { players: [{ name: 'player-c', points: [{ lat: 1.5, lng: 2.25 }] }], scoring: 'midpoint' },
    true,
  ],
  ['player names: blanks and non-strings dropped', pn(['player-a', ' ', 3, 'player-b']), { playerNames: ['player-a', 'player-b'] }, true],
  ['player names: not base64', '?pn=a', null, true],
  ['player names: all blank', pn(['', ' ']), null, true],
];

const ENCODE: [string, URLState, string | { throws: string }][] = [
  ['a point', { targets: { type: 'p', entries: [[1, 2]] } }, '?t=p:dg*TWO7Iw'],
  ['a circle with no radius takes 500 km', { targets: { type: 'c', entries: [[1, 2]] } }, '?t=c:dg*TWO7IwGs'],
  ['a radius is capped at 5775 km', { targets: { type: 'c', entries: [[1, 2, 99999]] } }, '?t=c:dg*TWO7Iw;;'],
  ['a NaN radius', { targets: { type: 'c', entries: [[1, 2, Number.NaN]] } }, '?t=c:dg*TWO7IwNaN'],
  ['a line needs four numbers', { targets: { type: 'l', entries: [[1, 2]] } }, '?t=l:'],
  ['no entries, no t', { targets: { type: 'p', entries: [] } }, ''],
  [
    'a grid of points, lattice-encoded',
    { targets: { type: 'p', entries: grid() } },
    '?t=pLBBABKq/AAAD0AAAAAAAAABABKq/AAAE4AAAAAAAAABAAABACADBABBBCBDCACBCCCDDADBDCDD',
  ],
  // biome-ignore lint/suspicious/noApproximativeNumericConstant: a zoom to round, not π
  ['the view is rounded', { view: { lat: 1.23456789, lng: -0.0000001, zoom: 3.14159 } }, '?v=1.234568,0,3.1'],
  ['a NaN view', { view: { lat: Number.NaN, lng: 1e21, zoom: 2 } }, '?v=NaN,1e+21,2'],
  ['ids go in raw', { filter: { mode: 'i', mid: 'a&o=b' } }, '?f=i:a&o=b'],
  ['an empty style is left out', { style: '' }, ''],
  ['no layers, no l', { layers: {} }, ''],
  ['layers', { layers: { points: false, voronoi: true } }, '?l=points:0;voronoi:1'],
  ['scoring', { scoring: 'midpoint' }, '?sc=m'],
  ['player names', { playerNames: ['player-a'] }, '?pn=WyJwbGF5ZXItYSJd'],
  ['empty lists are left out', { players: [], playerNames: [] }, ''],
  ['players', { players: [{ name: 'player-b', points: [{ lat: 1.5, lng: 2.25 }] }] }, '?pl=W1sicGxheWVyLWIiLFtbMS41LDIuMjVdXV1d'],
  [
    'every param, in its order',
    {
      scoring: 'closest',
      playerNames: ['player-a'],
      players: [{ name: 'player-b', points: [{ lat: 1, lng: 2 }] }],
      layers: { points: true },
      projection: 'globe',
      style: 'dark',
      view: { lat: 1, lng: 2, zoom: 3 },
      overlay: { mid: 'overlay-d' },
      filter: { mode: 'o', mid: 'mid-a' },
      targets: { type: 'p', entries: [[1, 2]] },
    },
    '?t=p:dg*TWO7Iw&f=o:mid-a&o=overlay-d&v=1,2,3&m=dark&pr=globe&l=points:1&pl=W1sicGxheWVyLWIiLFtbMSwyXV1dXQ&pn=WyJwbGF5ZXItYSJd&sc=c',
  ],
  ['a NaN coordinate throws', { targets: { type: 'p', entries: [[Number.NaN, 2]] } }, { throws: 'RangeError' }],
];

const PATHS: [string, URLState, 'single' | 'multi', string, string][] = [
  ['nothing', {}, 'single', '/closest/single', '/analysis/proximity'],
  ['midpoint, multi', { scoring: 'midpoint' }, 'multi', '/midpoint/multi', '/analysis/proximity?sc=m'],
  [
    'a target, closest',
    { targets: { type: 'p', entries: [[1, 2]] }, scoring: 'closest' },
    'single',
    '/closest/single?t=p:dg*TWO7Iw',
    '/analysis/proximity?t=p:dg*TWO7Iw&sc=c',
  ],
  ['names, no scoring', { playerNames: ['player-a'] }, 'multi', '/closest/multi?pn=WyJwbGF5ZXItYSJd', '/analysis/proximity?pn=WyJwbGF5ZXItYSJd'],
];

describe('readable cases, decoded as recorded', () => {
  it.each(DECODE)('%s', (_label, search, state, has) => {
    expect(links.decodeURLState(search)).toStrictEqual(state);
    expect(links.hasURLState(search)).toBe(has);
  });

  it('keeps a negative zero', () => {
    const entries = links.decodeURLState('?t=P:-0,0')?.targets?.entries;
    expect(entries).toHaveLength(1);
    expect(Object.is(entries?.[0][0], -0)).toBe(true);
    expect(Object.is(entries?.[0][1], 0)).toBe(true);
  });
});

describe('readable cases, encoded as recorded', () => {
  it.each(ENCODE)('%s', (_label, state, expected) => {
    expect(attempt(() => links.encodeURLState(state))).toStrictEqual(expected);
  });
});

describe('readable cases, where the links send them, as recorded', () => {
  it.each(PATHS)('%s', (_label, state, shape, off, on) => {
    expect(links.toolPath(state, shape)).toBe(off);
    expect(links.toolPath(state, shape, { analysisLinks: true })).toBe(on);
  });
});
