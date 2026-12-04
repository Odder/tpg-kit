/**
 * TPG string template engine
 *
 * Renders midpoint data into a customizable text format for sharing.
 * Uses {{variable}} syntax for template placeholders.
 *
 * Available template variables:
 *
 *   player1.name         - Player/list name (data source name, e.g., "player-a")
 *   player1.description  - Point description/place name (e.g., "New York")
 *   player1.coordinate   - "lat, lng" at 6 decimal places
 *   player1.lat          - Latitude at 6 decimals
 *   player1.lng          - Longitude at 6 decimals
 *   player1.flag         - Country flag emoji (or globe if unknown)
 *   player1.country      - Short country name (e.g., "USA")
 *   player1.region       - State/province (e.g., "California")
 *   player1.location     - Combined "Region, Country" or just "Country"
 *
 *   player2.*            - Same fields for Player B
 *
 *   midpoint.coordinate  - Midpoint "lat, lng" at 6 decimal places
 *   midpoint.lat         - Midpoint latitude at 6 decimals
 *   midpoint.lng         - Midpoint longitude at 6 decimals
 *   midpoint.flag        - Country flag emoji (or wave if ocean)
 *   midpoint.country     - Short country name
 *   midpoint.region      - State/province
 *   midpoint.location    - Combined "Region, Country" or just "Country"
 *
 *   distance.km          - Distance in km (rounded), uses distanceToTarget if set, else distanceAB
 *   distance.miles       - Same in miles (rounded)
 *   distance.ab.km       - Distance between A and B in km (rounded)
 *   distance.ab.miles    - Same in miles (rounded)
 *   distance.target.km   - Distance to target in km (empty if no target)
 *   distance.target.miles - Same in miles (empty if no target)
 *
 *   rank                 - 1-indexed rank in results
 */

import type { CombinationResult, Point } from '@tpg-kit/geo';
import type { LocationInfo } from './location-identifier';
import { formatCoordinate } from '@tpg-kit/geo';

const KM_TO_MILES = 0.621371;

export const DEFAULT_TPG_TEMPLATE = `@{{player1.name}} {{player1.coordinate}}
{{player1.description}}, {{player1.country}} {{player1.flag}}

@{{player2.name}} {{player2.coordinate}}
{{player2.description}}, {{player2.country}} {{player2.flag}}

midpoint: {{midpoint.coordinate}} {{midpoint.flag}}
distance: ~{{distance.km}}km (~{{distance.miles}}miles)`;

export interface TemplateContext {
  result: CombinationResult;
  rank: number;
  team?: { playerAName: string; playerBName: string };
  listAName?: string; // Data source / player name for list A
  listBName?: string; // Data source / player name for list B
  locations: {
    pointA: LocationInfo | null;
    pointB: LocationInfo | null;
    midpoint: LocationInfo | null;
  };
}

function formatLocation(loc: LocationInfo | null): string {
  if (!loc) return '';
  if (loc.regionName) return `${loc.regionName}, ${loc.countryName}`;
  return loc.countryName;
}

export function buildTemplateData(ctx: TemplateContext): Record<string, string> {
  const { result, rank, team, locations } = ctx;
  const pointA = result.pointA as Point;
  const pointB = result.pointB as Point;
  const midpoint = result.midpoint as Point;

  const locA = locations.pointA;
  const locB = locations.pointB;
  const locMid = locations.midpoint;

  const distKm = result.distanceToTarget ?? result.distanceAB;

  return {
    'player1.name': team?.playerAName || ctx.listAName || '',
    'player1.description': pointA.description || '',
    'player1.coordinate': formatCoordinate(pointA.lat, pointA.lng, 6),
    'player1.lat': pointA.lat.toFixed(6),
    'player1.lng': pointA.lng.toFixed(6),
    'player1.flag': locA?.flag || '🌍',
    'player1.country': locA?.countryName || '',
    'player1.region': locA?.regionName || '',
    'player1.location': formatLocation(locA),

    'player2.name': team?.playerBName || ctx.listBName || '',
    'player2.description': pointB.description || '',
    'player2.coordinate': formatCoordinate(pointB.lat, pointB.lng, 6),
    'player2.lat': pointB.lat.toFixed(6),
    'player2.lng': pointB.lng.toFixed(6),
    'player2.flag': locB?.flag || '🌍',
    'player2.country': locB?.countryName || '',
    'player2.region': locB?.regionName || '',
    'player2.location': formatLocation(locB),

    'midpoint.coordinate': formatCoordinate(midpoint.lat, midpoint.lng, 6),
    'midpoint.lat': midpoint.lat.toFixed(6),
    'midpoint.lng': midpoint.lng.toFixed(6),
    'midpoint.flag': locMid?.flag || '🌍',
    'midpoint.country': locMid?.countryName || '',
    'midpoint.region': locMid?.regionName || '',
    'midpoint.location': formatLocation(locMid),

    'distance.km': Math.round(distKm).toString(),
    'distance.miles': Math.round(distKm * KM_TO_MILES).toString(),
    'distance.ab.km': Math.round(result.distanceAB).toString(),
    'distance.ab.miles': Math.round(result.distanceAB * KM_TO_MILES).toString(),
    'distance.target.km': result.distanceToTarget !== undefined ? Math.round(result.distanceToTarget).toString() : '',
    'distance.target.miles': result.distanceToTarget !== undefined ? Math.round(result.distanceToTarget * KM_TO_MILES).toString() : '',

    'rank': (rank + 1).toString(),
  };
}

/**
 * Render a template string by replacing {{variable}} placeholders with data values.
 * Unknown variables are replaced with empty strings.
 */
export function renderTemplate(template: string, data: Record<string, string>): string {
  return template.replace(/\{\{(\w+(?:\.\w+)*)\}\}/g, (_match, key) => {
    return data[key] ?? '';
  });
}
