/**
 * Build deep links from a round into the analysis tools, via the URL-state
 * encoder (`lib/url-state.ts`): `?t=…` (target), `?pl=…` (players), `?pn=…`
 * (players by name). Official games are closest-scored, so every link says so.
 * Which page opens is the `analysisLinks` flag's call (lib/tool-link.ts).
 */

import type { URLPlayer } from './url-state';
import { toolPath, type ToolLinkOptions } from './tool-link';
import type { Coordinate } from '@tpg-kit/geo';

export interface RoundFieldEntry {
  name: string;
  coord: Coordinate;
}

/** Just the target — it lands in the setup you're in, next to your own data. */
export function roundTargetLink(target: Coordinate, options?: ToolLinkOptions): string {
  return toolPath({ targets: { type: 'p', entries: [[target.lat, target.lng]] }, scoring: 'closest' }, 'single', options);
}

/** Target plus the whole field as players — offered as a setup of its own. */
export function roundFieldLink(target: Coordinate, field: RoundFieldEntry[], options?: ToolLinkOptions): string {
  const players: URLPlayer[] = field.map((f) => ({ name: f.name, points: [f.coord] }));
  return toolPath({ targets: { type: 'p', entries: [[target.lat, target.lng]] }, players, scoring: 'closest' }, 'multi', options);
}

/** A roster of point-sets (no target) for free exploration. */
export function rosterLink(players: URLPlayer[], options?: ToolLinkOptions): string {
  return toolPath({ players, scoring: 'closest' }, 'multi', options);
}

/**
 * This player's full dataset, loaded by name from the tracker (all their
 * guesses across every tracker, not just the games API).
 */
export function playerDatasetLink(name: string, options?: ToolLinkOptions): string {
  return toolPath({ playerNames: [name], scoring: 'closest' }, 'single', options);
}
