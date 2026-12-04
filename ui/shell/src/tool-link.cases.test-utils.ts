// The shell's toolPath against its golden: these states and shapes, each with the analysisLinks flag
// off (as shipped) and on, which link.test.ts plays with the shell's flag. All synthetic (D24).
import type { URLState } from '@tpg-kit/links';

export interface ToolLinkCase {
  name: string;
  state: URLState;
  shape: 'single' | 'multi';
}

const target = { type: 'p', entries: [[60.17, 24.94]] } as URLState['targets'];
const two = {
  type: 'p',
  entries: [
    [60.17, 24.94],
    [-33.8568, 151.2153],
  ],
} as URLState['targets'];
const players = [
  { name: 'player-a', points: [{ lat: 48.8584, lng: 2.2945 }] },
  {
    name: 'player-b',
    points: [
      { lat: 41.8902, lng: 12.4922 },
      { lat: 40.4153, lng: -3.6844 },
    ],
  },
] as URLState['players'];

export const TOOL_LINK_CASES: ToolLinkCase[] = [
  { name: 'a target, closest, single', state: { targets: target, scoring: 'closest' }, shape: 'single' },
  { name: 'a target, no scoring (host {maplink})', state: { targets: target }, shape: 'single' },
  { name: 'a target, midpoint, single', state: { targets: target, scoring: 'midpoint' }, shape: 'single' },
  { name: 'two targets and a field, closest, multi', state: { targets: two, players, scoring: 'closest' }, shape: 'multi' },
  { name: 'a field, midpoint, multi', state: { targets: target, players, scoring: 'midpoint' }, shape: 'multi' },
  { name: 'a roster only, closest, multi', state: { players, scoring: 'closest' }, shape: 'multi' },
  { name: 'a dataset by name, closest, single', state: { playerNames: ['player-a'], scoring: 'closest' }, shape: 'single' },
  { name: 'names to encode', state: { playerNames: ['player a & b', 'Ünïcode/№'], scoring: 'closest' }, shape: 'single' },
  { name: 'nothing at all', state: {}, shape: 'single' },
  { name: 'nothing, midpoint, multi', state: { scoring: 'midpoint' }, shape: 'multi' },
];
