// The mock's own world, beside the mock backend's (@tpg-kit/client/mock): the tracker's players and
// the CSV editor's datasets. All synthetic (D24): the backend's cast names (player-a …), public
// landmarks for coordinates, and times on the backend's clock (MOCK_EPOCH, 2030-03-14T12:00:00Z).
import { MOCK_EPOCH } from '@tpg-kit/client/mock';
import type { Point } from '@tpg-kit/geo';
import { DEFAULT_THEME, THEMES } from '@tpg-kit/tokens';
import type { MapTheme } from '../services';

/** A player in the imported tracker dataset. */
export interface MockPlayer {
  /** A tracker id (`tracker:<handle>`), as the player facade gives them. */
  id: string;
  name: string;
  username?: string;
  /** In-game names the tracker knows them by. */
  aliases?: string[];
  points: Point[];
}

/** A dataset in the CSV editor. */
export interface MockDataset {
  id: string;
  name: string;
  points: Point[];
  createdAt: number;
  modifiedAt: number;
}

const DAY = 24 * 60 * 60 * 1000;
const at = (offset: number) => MOCK_EPOCH + offset;

const EIFFEL_TOWER: Point = { lat: 48.8584, lng: 2.2945, description: 'Eiffel Tower' };
const COLOSSEUM: Point = { lat: 41.8902, lng: 12.4922, description: 'Colosseum' };
const PUERTA_DEL_SOL: Point = { lat: 40.4153, lng: -3.6844, description: 'Puerta del Sol' };
const TOWER_BRIDGE: Point = { lat: 51.5055, lng: -0.0754, description: 'Tower Bridge' };
const BRANDENBURG_GATE: Point = { lat: 52.5163, lng: 13.3777, description: 'Brandenburg Gate' };
const TOKYO_TOWER: Point = { lat: 35.6586, lng: 139.7454, description: 'Tokyo Tower' };
const STATUE_OF_LIBERTY: Point = { lat: 40.6892, lng: -74.0445, description: 'Statue of Liberty' };
const SYDNEY_OPERA_HOUSE: Point = { lat: -33.8568, lng: 151.2153, description: 'Sydney Opera House' };

/** The tracker's players: the backend's cast, by their usernames. */
export const MOCK_PLAYERS: readonly MockPlayer[] = [
  { id: 'tracker:player-a', name: 'player-a', aliases: ['player-a-alt'], points: [EIFFEL_TOWER, COLOSSEUM, PUERTA_DEL_SOL] },
  { id: 'tracker:player-b', name: 'player-b', points: [TOWER_BRIDGE, BRANDENBURG_GATE] },
  { id: 'tracker:player-c', name: 'player-c', points: [TOKYO_TOWER] },
  { id: 'tracker:player-d', name: 'player-d', points: [STATUE_OF_LIBERTY, SYDNEY_OPERA_HOUSE] },
];

/** The CSV editor's datasets. */
export const MOCK_DATASETS: readonly MockDataset[] = [
  { id: 'dataset-1', name: 'European landmarks', points: [EIFFEL_TOWER, COLOSSEUM, TOWER_BRIDGE], createdAt: at(-10 * DAY), modifiedAt: at(-2 * DAY) },
  { id: 'dataset-2', name: 'Harbours', points: [SYDNEY_OPERA_HOUSE, STATUE_OF_LIBERTY], createdAt: at(-5 * DAY), modifiedAt: at(-1 * DAY) },
];

/** When the tracker dataset was imported, by default: an hour before the clock starts (fresh). */
export const MOCK_TRACKER_IMPORTED_AT = at(-60 * 60 * 1000);

const theme = THEMES[DEFAULT_THEME];

/** The settings' default map theme; its theme colours read the tokens. */
export const DEFAULT_MAP_THEME: MapTheme = {
  targetColor: theme['accent-red'],
  colorA: theme['accent-blue'],
  colorADerived: '#22d3ee',
  colorB: theme['accent-purple'],
  colorBDerived: '#ec4899',
  colorABDerived: theme['accent-green'],
  pointSize: 5,
  targetSize: 10,
  highlightSize: 10,
  pointBorders: true,
  targetBorders: true,
  highlightBorders: true,
};
