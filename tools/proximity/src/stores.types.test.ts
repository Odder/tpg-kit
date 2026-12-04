// The stores are what the lower packages take in their place: ui/map's Layers panel reads the
// KML overlay and the polygon filter as KmlOverlayState and PolygonFilterState (D46), and the widgets'
// dataset cards and team modal take the closest store, the analysis store and the polygon filter as
// their rosters and filter. A page passes the store modules themselves (`roster={closest}`),
// so each module must satisfy the interface as it is: typecheck (tsconfig.test.json) checks the
// assignments below, and the test checks they're the modules' own functions.
import type { KmlOverlayState, PolygonFilterState } from '@tpg-kit/map';
import type { GroupsRoster, PlayersPolygonFilter, PlayersRoster, PolygonFilterWidgetState, TeamsRoster } from '@tpg-kit/widgets';
import { describe, expect, it } from 'vitest';
import * as analysis from './stores/analysis';
import * as closest from './stores/closest';
import * as kmlOverlay from './stores/kml-overlay';
import * as polygonFilter from './stores/polygon-filter';

const kml: KmlOverlayState = kmlOverlay;
const filter: PolygonFilterState = polygonFilter;
const widgetFilter: PolygonFilterWidgetState = polygonFilter;
const playersFilter: PlayersPolygonFilter = polygonFilter;
const players: PlayersRoster = closest;
const groups: GroupsRoster = closest;
const teams: TeamsRoster = analysis;

describe('the stores, as the lower packages take them', () => {
  it('are the modules themselves', () => {
    expect([kml, filter, widgetFilter, playersFilter, players, groups, teams]).toEqual([
      kmlOverlay,
      polygonFilter,
      polygonFilter,
      polygonFilter,
      closest,
      closest,
      analysis,
    ]);
  });
});
