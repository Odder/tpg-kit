// createMockMapSettings: every member, the settings' defaults,
// reactivity through the controls, the storage (in memory, seeded, or the test's own) and the maps
// <Map> reports. And createLayerPlace, the stand-in for the one the package exports.
import * as geo from '@tpg-kit/geo';
import { DEFAULT_TPG_TEMPLATE } from '@tpg-kit/import';
import { createEffect, createRoot, flush } from 'solid-js';
import { describe, expect, it } from 'vitest';
import { createLayerPlace, createMockMapSettings, DEFAULT_MAP_THEME } from './index';

describe('createMockMapSettings', () => {
  it('starts from the settings’ defaults', () => {
    const { settings } = createMockMapSettings();
    // The default map theme, value for value (its theme colours read the tokens).
    expect(settings.mapTheme()).toEqual({
      targetColor: '#ef4444',
      colorA: '#3b82f6',
      colorADerived: '#22d3ee',
      colorB: '#a855f7',
      colorBDerived: '#ec4899',
      colorABDerived: '#22c55e',
      pointSize: 5,
      targetSize: 10,
      highlightSize: 10,
      pointBorders: true,
      targetBorders: true,
      highlightBorders: true,
    });
    expect(DEFAULT_MAP_THEME).toEqual(settings.mapTheme());
    expect(settings.settings()).toEqual({ tpgCopyTemplate: DEFAULT_TPG_TEMPLATE });
    expect([settings.formatDistance(0.5), settings.formatDistance(5), settings.formatDistance(50), settings.formatDistance(500)]).toEqual([
      '500 m',
      '5.00 km',
      '50.0 km',
      '500 km',
    ]);
    expect([settings.convertDistance(10), settings.kmFromDisplay(10), settings.getDistanceUnitLabel()]).toEqual([10, 10, 'km']);
  });

  it('takes its starting values, and changes them through the controls, reactively', () => {
    const { settings, control } = createMockMapSettings({ unit: 'miles', precision: 'fixed', tpgCopyTemplate: 'T', mapTheme: { colorA: '#010101' } });
    expect([settings.formatDistance(16.09344), settings.getDistanceUnitLabel(), settings.settings().tpgCopyTemplate, settings.mapTheme().colorA]).toEqual([
      '10.000 mi',
      'mi',
      'T',
      '#010101',
    ]);
    const seen: string[] = [];
    const dispose = createRoot((d) => {
      createEffect(
        () => `${settings.formatDistance(1)} ${settings.mapTheme().colorB} ${settings.settings().tpgCopyTemplate}`,
        (line) => void seen.push(line),
      );
      return d;
    });
    // The effect first runs at the flush after it's made. Each control flushes by itself, so every
    // change below is a run of its own.
    flush();
    control.setUnit('km');
    control.setPrecision('smart');
    control.setMapTheme({ colorB: '#020202' });
    control.setTpgCopyTemplate('U');
    dispose();
    expect(seen).toEqual(['3281 ft #a855f7 T', '1.000 km #a855f7 T', '1.00 km #a855f7 T', '1.00 km #020202 T', '1.00 km #020202 U']);
    expect(settings.mapTheme().colorA).toBe('#010101'); // setMapTheme merges
    expect([settings.convertDistance(1), settings.kmFromDisplay(1)]).toEqual([1, 1]);
    control.setUnit('miles');
    // geo's own conversions, with the unit the mock holds.
    expect([settings.convertDistance(7), settings.kmFromDisplay(7), settings.getDistanceUnitLabel()]).toEqual([
      geo.convertDistance(7, { unit: 'miles' }),
      geo.kmFromDisplay(7, { unit: 'miles' }),
      'mi',
    ]);
  });

  it('keeps <Map>’s choices in memory, seeded, or in the storage it is given', () => {
    const memory = createMockMapSettings({ storage: { tpg_map_projection: 'globe' } });
    expect(memory.settings.storage.getItem('tpg_map_projection')).toBe('globe');
    memory.settings.storage.setItem('tpg_map_labels', 'false');
    memory.settings.storage.removeItem('tpg_map_projection');
    expect(memory.settings.storage.getItem('missing')).toBeNull();
    expect(memory.control.storage()).toEqual({ tpg_map_labels: 'false' });

    localStorage.clear();
    const real = createMockMapSettings({ storage: localStorage });
    real.settings.storage.setItem('tpg_map_tile_style', 'osm');
    expect(localStorage.getItem('tpg_map_tile_style')).toBe('osm');
    expect(real.control.storage()).toEqual({});
    localStorage.clear();
  });

  it('records the maps <Map> makes, and passes them on', () => {
    const passed: unknown[] = [];
    const { settings, control } = createMockMapSettings({ onMapCreated: (m) => passed.push(m) });
    const a = { n: 1 } as never;
    const b = { n: 2 } as never;
    settings.onMapCreated?.(a);
    settings.onMapCreated?.(b);
    expect(control.maps()).toEqual([a, b]);
    expect(passed).toEqual([a, b]);
  });
});

describe('createLayerPlace, for a test that stands in for the whole package', () => {
  it('given a layer to stay under, adds the layer under it, as a component did before it had a place', () => {
    const calls: unknown[][] = [];
    const map = { addLayer: (...args: unknown[]) => void calls.push(args) } as never;
    const field = { id: 'field', type: 'raster', source: 'field' } as const;
    createLayerPlace().add(map, field, 'labels');
    createLayerPlace().add(map, field, undefined);
    expect(calls).toEqual([[field, 'labels'], [field]]);
  });

  it('adds the layer with the one argument, asks the map nothing else, and marks its place with an empty text node', () => {
    const calls: unknown[][] = [];
    // A stand-in map that has addLayer and nothing more: anything else the place asked of it would throw.
    const map = { addLayer: (...args: unknown[]) => void calls.push(args) } as never;
    const place = createLayerPlace();
    const fill = { id: 'own-fill', type: 'fill', source: 'own' } as const;
    const line = { id: 'own-line', type: 'line', source: 'own' } as const;
    place.add(map, fill);
    place.add(map, line);
    expect(calls).toEqual([[fill], [line]]);
    expect(place.mark.nodeType).toBe(Node.TEXT_NODE);
    expect(place.mark.data).toBe('');
  });
});
