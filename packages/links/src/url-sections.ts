// What a shared link carries, as sections a person can tick before applying it: the
// targets, the players, the map's view, style and projection, the overlays and the layer
// toggles. ImportModal lists the sections and applies the ticked ones; this describes them and
// picks them out of the state.

import { formatCoordinate } from '@tpg-kit/geo';
import type { URLState, URLTargetState } from './url-state';

/** One part of a link's state, described for the import dialog. */
export interface URLStateSection {
  /** The part of the state it stands for (`pickURLState` takes these). */
  id: string;
  label: string;
  /** The heading it's listed under. */
  group: string;
  description: string;
  /** More, shown under the description (one coordinate per line, names, layers). */
  detail?: string;
}

function describeTargets(targets: URLTargetState, formatDistance: (km: number) => string): URLStateSection {
  const typeLabel = targets.type === 'p' ? 'point' : targets.type === 'l' ? 'line' : 'circle';
  const coords = targets.entries.map((e) => {
    if (targets.type === 'l' && e.length >= 4) {
      return `${formatCoordinate(e[0], e[1], 4)} to ${formatCoordinate(e[2], e[3], 4)}`;
    }
    if (targets.type === 'c' && e.length >= 3) {
      return `${formatCoordinate(e[0], e[1], 4)} (${formatDistance(e[2])} radius)`;
    }
    return formatCoordinate(e[0], e[1], 4);
  });
  return {
    id: 'targets',
    label: 'Targets',
    group: 'Target',
    description: `${targets.entries.length} ${typeLabel} target${targets.entries.length !== 1 ? 's' : ''}`,
    detail: coords.join('\n'),
  };
}

/**
 * The sections of `state` that are there, in a fixed order: targets, players, player datasets,
 * map view, style and projection, polygon filter, overlay, layer toggles. `formatDistance` writes
 * a circle's radius (km) in the user's unit.
 */
export function describeURLState(state: URLState, formatDistance: (km: number) => string): URLStateSection[] {
  const sections: URLStateSection[] = [];

  if (state.targets) {
    sections.push(describeTargets(state.targets, formatDistance));
  }

  if (state.players && state.players.length > 0) {
    const n = state.players.length;
    const subs = state.players.reduce((s, p) => s + p.points.length, 0);
    const names = state.players.map((p) => p.name);
    sections.push({
      id: 'players',
      label: 'Players',
      group: 'Players',
      description: `${n} player${n !== 1 ? 's' : ''}${subs > n ? ` · ${subs} submissions` : ''}`,
      detail: names.slice(0, 12).join(', ') + (names.length > 12 ? `, +${names.length - 12} more` : ''),
    });
  }

  if (state.playerNames && state.playerNames.length > 0) {
    const n = state.playerNames.length;
    sections.push({
      id: 'playerNames',
      label: n === 1 ? 'Player dataset' : 'Player datasets',
      group: 'Players',
      description: `Load ${n} player${n !== 1 ? 's' : ''} by name (full dataset)`,
      detail: state.playerNames.slice(0, 12).join(', ') + (n > 12 ? `, +${n - 12} more` : ''),
    });
  }

  if (state.view) {
    sections.push({
      id: 'view',
      label: 'Map view',
      group: 'Map',
      description: `${state.view.lat.toFixed(2)}, ${state.view.lng.toFixed(2)} zoom ${state.view.zoom.toFixed(1)}`,
    });
  }

  if (state.style) {
    sections.push({
      id: 'style',
      label: 'Map style',
      group: 'Map',
      description: state.style,
    });
  }

  if (state.projection) {
    sections.push({
      id: 'projection',
      label: 'Projection',
      group: 'Map',
      description: state.projection,
    });
  }

  if (state.filter) {
    sections.push({
      id: 'filter',
      label: 'Polygon filter',
      group: 'Overlays',
      description: `${state.filter.mode === 'i' ? 'Inside' : 'Outside'} polygons`,
    });
  }

  if (state.overlay) {
    sections.push({
      id: 'overlay',
      label: 'Geo overlay',
      group: 'Overlays',
      description: 'My Maps overlay',
    });
  }

  if (state.layers) {
    const entries = Object.entries(state.layers);
    sections.push({
      id: 'layers',
      label: 'Layer toggles',
      group: 'Layers',
      description: `${entries.length} layer override${entries.length !== 1 ? 's' : ''}`,
      detail: entries.map(([id, on]) => `${id}: ${on ? 'on' : 'off'}`).join(', '),
    });
  }

  return sections;
}

/**
 * The parts of `state` whose section ids are in `active`, as a new state with those fields only
 * (in the sections' order). Nothing else of `state` comes along, its scoring mode included.
 */
export function pickURLState(state: URLState, active: ReadonlySet<string>): URLState {
  const filtered: URLState = {};

  if (active.has('targets') && state.targets) filtered.targets = state.targets;
  if (active.has('players') && state.players) filtered.players = state.players;
  if (active.has('playerNames') && state.playerNames) filtered.playerNames = state.playerNames;
  if (active.has('view') && state.view) filtered.view = state.view;
  if (active.has('style') && state.style) filtered.style = state.style;
  if (active.has('projection') && state.projection) filtered.projection = state.projection;
  if (active.has('filter') && state.filter) filtered.filter = state.filter;
  if (active.has('overlay') && state.overlay) filtered.overlay = state.overlay;
  if (active.has('layers') && state.layers) filtered.layers = state.layers;

  return filtered;
}
