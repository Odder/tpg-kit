// @vitest-environment jsdom
// The shell's two providers (D45, D46): ShellApp gives every page the widgets' Services and the
// map's MapSettings, built from the same store functions. A real widget (ImportModal, which formats
// a target's radius through Services.settings) and a real map component (InfoPopup, which formats a
// distance through MapSettings) on one page read the same unit, and two probes read the same theme
// accessor through each provider. Every member is the store's own export, and api, servers and
// storage are the site's one client, registry and storage.
import '../../../tooling/vitest/jsdom.test-utils';
import type { MapSettings } from '@tpg-kit/map';
import type { Services } from '@tpg-kit/widgets';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { quietWarnings, renderShell, siteWith } from './shell-app.test-utils';

let shell: Awaited<ReturnType<typeof renderShell>> | null = null;
afterAll(() => {
  shell?.dispose();
  vi.unstubAllGlobals();
});

describe('the shell’s providers', () => {
  it('give a widget and a map component one theme and one set of formatters, the stores’ own', async () => {
    const diagnostics = quietWarnings(); // the tracker's load warns: jsdom has no IndexedDB
    const solid = await import('solid-js');
    const { insert } = await import('@solidjs/web');
    const { ImportModal, useServices } = await import('@tpg-kit/widgets');
    const { InfoPopup, useMapSettings } = await import('@tpg-kit/map');
    let seen: { services: Services; map: MapSettings } | null = null;

    const Probe = () => {
      const services = useServices();
      const map = useMapSettings();
      seen = { services, map };
      const root = document.createElement('div');
      root.dataset.page = 'probe';
      const themeW = root.appendChild(document.createElement('span'));
      themeW.dataset.probe = 'widgets';
      insert(themeW, () => services.settings.mapTheme().colorA);
      const themeM = root.appendChild(document.createElement('span'));
      themeM.dataset.probe = 'map';
      insert(themeM, () => map.mapTheme().colorA);
      const popup = root.appendChild(document.createElement('div'));
      popup.dataset.probe = 'popup';
      insert(popup, () =>
        solid.createComponent(InfoPopup, {
          data: { coordinate: { lat: 1, lng: 2 }, distance: 12.5, type: 'point' },
          position: { x: 0, y: 0 },
          onClose: () => {},
        }),
      );
      insert(root, () =>
        solid.createComponent(ImportModal, { isOpen: true, state: { targets: { type: 'c', entries: [[1, 2, 12.5]] } }, onClose: () => {}, onApply: () => {} }),
      );
      return root;
    };

    shell = await renderShell(siteWith({ probe: Probe }), '/probe', () => document.querySelector('[data-page="probe"]') !== null);
    const store = await import('./settings/settings');
    const api = await import('./api/site-api');
    const { siteStorage } = await import('./services');
    const got = seen as unknown as { services: Services; map: MapSettings };

    // One function object per member, the store's own, through both providers.
    const s = got.services.settings;
    const m = got.map;
    for (const name of ['mapTheme', 'formatDistance', 'convertDistance', 'kmFromDisplay', 'getDistanceUnitLabel'] as const) {
      expect(s[name]).toBe(m[name]);
      expect(s[name]).toBe(store[name]);
    }
    expect(s.playerSource).toBe(store.playerSource);
    expect(s.distanceFormat).toBe(store.distanceFormat);
    expect(m.settings).toBe(store.settings);
    expect(got.services.api).toBe(api.siteApi());
    expect(got.services.servers).toBe(api.siteServers());
    expect(got.services.storage).toBe(siteStorage);
    expect(m.storage).toBe(siteStorage);
    expect(got.services.link).toBe((await import('./link')).link);

    const text = (probe: string) => document.querySelector(`[data-probe="${probe}"]`)?.textContent ?? '';
    const modal = () => document.body.textContent ?? '';
    expect(text('widgets')).toBe(store.defaultMapTheme.colorA);
    expect(text('map')).toBe(store.defaultMapTheme.colorA);
    expect(text('popup')).toContain('Distance: 12.5 km');
    expect(modal()).toContain('(12.5 km radius)');

    // A change to the settings reaches both, at Solid's next flush.
    const { flush } = await import('solid-js');
    store.setSettings({ distanceUnit: 'miles' });
    flush();
    expect(text('popup')).toContain('Distance: 7.77 mi');
    expect(modal()).toContain('(7.77 mi radius)');
    store.setMapTheme({ colorA: '#101010' });
    flush();
    expect(text('widgets')).toBe('#101010');
    expect(text('map')).toBe('#101010');
    expect(JSON.parse(localStorage.getItem('tpg_settings') ?? '{}')).toMatchObject({ distanceUnit: 'miles', mapTheme: { colorA: '#101010' } });
    expect(diagnostics()).toEqual([]);
  });
});
