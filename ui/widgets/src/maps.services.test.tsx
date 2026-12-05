// The map widgets' seams (D45, D46), which the goldens can't isolate: there the map settings' theme
// IS the services' (the cases build them as the shell will), so a widget reading the wrong one would
// still pass. Here: which widget needs which provider; that CommunityMap reads the map theme through
// the services, from the nearest provider, and not the map settings'; that the cases' map settings
// are built as the shell builds them (the same accessors); the D38 constants in GamesMap; and the
// entry, through the Games barrel.
import { MapSettingsProvider, type MapSettings, useMapSettings } from '@tpg-kit/map';
import { createMockMapSettings } from '@tpg-kit/map/mock';
import { DEFAULT_THEME, THEMES } from '@tpg-kit/tokens';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { type JSX, render } from '@solidjs/web';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { maps, resetTrace, trace } from '../../map/src/fake-maplibre.test-utils';
import { mounting } from './throws.test-utils';
import { mapSettingsFor, setDesktop } from './maps.cases.test-utils';
import { createMockServices } from './mock';
import { DEFAULT_MAP_THEME } from './mock/data';
import { type Services, useServices } from './services';

vi.mock('maplibre-gl', async () => await import('../../map/src/fake-maplibre.test-utils'));

setDesktop();
const widgets = await import('./index');
const barrel = await import('./features/Games');
const { kit } = await import('./maps.kit.test-utils');
const { CommunityMap, GamesMap, MapPreviewModal, ServicesProvider } = widgets;

const SRC = dirname(fileURLToPath(import.meta.url));
const NO_SERVICES = /<ServicesProvider> provides them; .* has no provider above this read/;
const NO_MAP_SETTINGS = /<MapSettingsProvider> provides them; .* has no provider above this read/;
const flush = () => new Promise<void>((r) => setTimeout(r, 0));
const POINTS = [
  { lat: 48.8584, lng: 2.2945, description: 'Eiffel Tower' },
  { lat: 41.8902, lng: 12.4922, description: 'Colosseum' },
];

// <Map>'s basemap style, answered with a small synthetic one
const STYLE = { version: 8, sources: {}, layers: [{ id: 'background', type: 'background' }] };
const originalFetch = globalThis.fetch;
beforeAll(() => {
  globalThis.fetch = (async () => ({ ok: true, status: 200, json: async () => JSON.parse(JSON.stringify(STYLE)) })) as unknown as typeof fetch;
});
afterAll(() => {
  globalThis.fetch = originalFetch;
});

const disposers: (() => void)[] = [];
afterEach(async () => {
  for (const dispose of disposers.splice(0)) {
    try {
      dispose();
    } catch {}
  }
  await flush();
  document.body.innerHTML = '';
  document.body.removeAttribute('style');
});
const mount = (view: () => JSX.Element) => {
  resetTrace();
  const root = document.createElement('div');
  document.body.append(root);
  disposers.push(render(view, root));
};
const services = (): Services => createMockServices().services;
const mapSettings = (o: Parameters<typeof createMockMapSettings>[0] = {}): MapSettings => createMockMapSettings(o).settings;
/** The point layer CommunityMap added last, as the fake recorded it: its colour, radius and stroke. */
const pointPaint = () => {
  const added = trace.filter((l) => l.startsWith('addLayer {"id":"community-preview-points-layer"'));
  const last = added[added.length - 1];
  if (!last) return null;
  const spec = JSON.parse(
    last
      .slice('addLayer '.length)
      .replace(/ before .*$/, '')
      .replace(/:undef\b/g, ':null'),
  );
  return { color: spec.paint['circle-color'], radius: spec.paint['circle-radius'], stroke: spec.paint['circle-stroke-width'] };
};
/** The paint CommunityMap set since `from` (a live theme change). */
const paintSince = (from: number) => trace.slice(from).filter((l) => l.startsWith('setPaintProperty community-preview-points-layer'));
const loaded = async () => {
  await flush();
  maps[maps.length - 1]?.emit('load', {}, []);
  await flush();
};

describe('which widget needs which provider', () => {
  it('GamesMap: the map settings (its <Map>), not the services', async () => {
    expect(mounting(() => <GamesMap target={{ lat: 50.8949, lng: 4.3415 }} />)).toThrow(NO_MAP_SETTINGS);
    mount(() => (
      <MapSettingsProvider settings={mapSettings()}>
        <GamesMap target={{ lat: 50.8949, lng: 4.3415 }} field={[{ coord: POINTS[0], place: 1 }]} />
      </MapSettingsProvider>
    ));
    await loaded();
    expect(maps.length).toBe(1);
    expect(trace.some((l) => l.startsWith('addLayer {"id":"games-field-batched-circle-layer"'))).toBe(true);
  });

  it('CommunityMap: the services always (the map theme), and the map settings once it has points', () => {
    expect(mounting(() => <CommunityMap points={[]} />)).toThrow(NO_SERVICES);
    expect(
      mounting(() => (
        <MapSettingsProvider settings={mapSettings()}>
          <CommunityMap points={POINTS} />
        </MapSettingsProvider>
      )),
    ).toThrow(NO_SERVICES);
    expect(
      mounting(() => (
        <ServicesProvider services={services()}>
          <CommunityMap points={POINTS} />
        </ServicesProvider>
      )),
    ).toThrow(NO_MAP_SETTINGS);
    mount(() => (
      <ServicesProvider services={services()}>
        <CommunityMap points={[]} />
      </ServicesProvider>
    ));
    expect(document.body.textContent).toContain('No points to preview.');
  });

  it('MapPreviewModal: neither while closed; open, what CommunityMap needs', () => {
    mount(() => <MapPreviewModal isOpen={false} onClose={() => {}} title="Points" points={POINTS} />);
    expect(document.body.textContent).toBe('');
    expect(mounting(() => <MapPreviewModal isOpen onClose={() => {}} title="Points" points={POINTS} />)).toThrow(NO_SERVICES);
    expect(
      mounting(() => (
        <ServicesProvider services={services()}>
          <MapPreviewModal isOpen onClose={() => {}} title="Points" points={POINTS} />
        </ServicesProvider>
      )),
    ).toThrow(NO_MAP_SETTINGS);
  });

  it('a page gives both, as the Kit does: then every one renders', async () => {
    const s = services();
    mount(() => (
      <kit.Provide services={s} mapSettings={mapSettingsFor(kit, s)}>
        <GamesMap target={null} />
        <CommunityMap points={POINTS} />
        <MapPreviewModal isOpen onClose={() => {}} title="Points" points={POINTS} />
      </kit.Provide>
    ));
    await loaded();
    expect(maps.length).toBe(3);
  });
});

describe('the map theme comes through the services (D45)', () => {
  it('CommunityMap paints with the services’ theme, not the map settings’ own, and follows it live', async () => {
    const made = createMockServices({ settings: { mapTheme: { ...DEFAULT_MAP_THEME, colorA: '#e11d48', pointSize: 8 } } });
    const map = createMockMapSettings({ mapTheme: { colorA: '#101010', pointSize: 2, pointBorders: false } });
    mount(() => (
      <ServicesProvider services={made.services}>
        <MapSettingsProvider settings={map.settings}>
          <CommunityMap points={POINTS} />
        </MapSettingsProvider>
      </ServicesProvider>
    ));
    await loaded();
    expect(pointPaint()).toEqual({ color: '#e11d48', radius: ['interpolate', ['linear'], ['zoom'], 0, 8, 8, 8, 12, 10, 16, 12], stroke: 1 });
    // the map settings' theme changing changes nothing here
    let from = trace.length;
    map.control.setMapTheme({ colorA: '#202020', pointBorders: true });
    await flush();
    expect(paintSince(from)).toEqual([]);
    // the services' does
    from = trace.length;
    made.control.setSettings({ mapTheme: { ...made.services.settings.mapTheme(), pointBorders: false } });
    await flush();
    expect(paintSince(from)).toContain('setPaintProperty community-preview-points-layer circle-stroke-width 0');
  });

  it('from the nearest ServicesProvider', async () => {
    const outer = createMockServices({ settings: { mapTheme: { ...DEFAULT_MAP_THEME, colorA: '#111111' } } }).services;
    const inner = createMockServices({ settings: { mapTheme: { ...DEFAULT_MAP_THEME, colorA: '#222222' } } }).services;
    mount(() => (
      <ServicesProvider services={outer}>
        <MapSettingsProvider settings={mapSettings()}>
          <ServicesProvider services={inner}>
            <CommunityMap points={POINTS} />
          </ServicesProvider>
        </MapSettingsProvider>
      </ServicesProvider>
    ));
    await loaded();
    expect(pointPaint()?.color).toBe('#222222');
  });
});

describe('the map settings, built as the shell builds them (D46)', () => {
  it('share the services’ map theme and distance functions, the same accessors; the rest is the map mock’s, over localStorage', () => {
    const s = services();
    const m = mapSettingsFor(kit, s);
    expect(m.mapTheme).toBe(s.settings.mapTheme);
    expect(m.formatDistance).toBe(s.settings.formatDistance);
    expect(m.convertDistance).toBe(s.settings.convertDistance);
    expect(m.kmFromDisplay).toBe(s.settings.kmFromDisplay);
    expect(m.getDistanceUnitLabel).toBe(s.settings.getDistanceUnitLabel);
    expect(m.storage).toBe(localStorage);
    expect(Object.keys(m).sort()).toEqual(Object.keys(createMockMapSettings().settings).sort());
  });

  it('under the Kit’s providers, a component reads one map theme through both', () => {
    const s = services();
    let same: boolean | undefined;
    const Probe = () => {
      same = useMapSettings().mapTheme === useServices().settings.mapTheme;
      return null;
    };
    mount(() => (
      <kit.Provide services={s} mapSettings={mapSettingsFor(kit, s)}>
        <Probe />
      </kit.Provide>
    ));
    expect(same).toBe(true);
  });
});

describe('the D38 colours', () => {
  const games = readFileSync(join(SRC, 'features/Games/GamesMap.tsx'), 'utf8');

  it('GamesMap’s theme colours are the tokens’ constants, with the same values', () => {
    expect(THEMES[DEFAULT_THEME]['accent-blue']).toBe('#3b82f6');
    expect(THEMES[DEFAULT_THEME]['accent-orange']).toBe('#f97316');
    expect(THEMES[DEFAULT_THEME]['accent-red']).toBe('#ef4444');
    expect(games).toContain("const FIELD_COLOR = THEMES[DEFAULT_THEME]['accent-blue'];");
    expect(games).toContain("const PENDING_COLOR = THEMES[DEFAULT_THEME]['accent-orange'];");
    expect(games).toContain("color={THEMES[DEFAULT_THEME]['accent-red']}");
  });

  it('the medal palette stays literal (exempt: not theme values)', () => {
    for (const hex of ['#fcd34d', '#cbd5e1', '#d8a373']) {
      expect(games).toContain(`'${hex}'`);
      expect(Object.values(THEMES[DEFAULT_THEME])).not.toContain(hex);
    }
  });
});

describe('MapTheme (D46)', () => {
  it('is @tpg-kit/map’s type, re-exported under the same name, not a copy of it', () => {
    const text = readFileSync(join(SRC, 'services.tsx'), 'utf8');
    expect(text).toContain("import type { MapTheme } from '@tpg-kit/map';");
    expect(text).toContain('export type { MapTheme };');
    expect(text).not.toMatch(/(?:interface|type) MapTheme\b(?! })/);
  });
});

describe('the entry', () => {
  it('@tpg-kit/widgets exports the map widgets', () => {
    for (const name of ['GamesMap', 'CommunityMap', 'MapPreviewModal']) expect(typeof (widgets as Record<string, unknown>)[name], name).toBe('function');
  });

  it('the Games cards come through the Games barrel: each name is the barrel’s own', () => {
    const names = Object.keys(barrel);
    expect(names.sort()).toEqual(
      [
        'Avatar',
        'Collapsible',
        'FormatChip',
        'GameCard',
        'GamesMap',
        'Hero',
        'LiveBadge',
        'OverviewCard',
        'PreGamePanel',
        'RoundLeaderboard',
        'RoundSelector',
        'SeasonCard',
        'SoonBadge',
        'StandingsTable',
        'Stat',
        'SubmissionTag',
        'useCountUp',
      ].sort(),
    );
    for (const name of names) expect((widgets as Record<string, unknown>)[name], name).toBe((barrel as Record<string, unknown>)[name]);
    // and src/index.ts names each of them once, from the barrel
    const index = readFileSync(join(SRC, 'index.ts'), 'utf8');
    expect(index).not.toMatch(/from '\.\/features\/Games\/[A-Za-z]+'/);
  });
});
