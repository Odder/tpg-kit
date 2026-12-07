// The settings store's writes, on a fresh copy started as the site install starts it. Its stored
// shapes, migrations and formatters are the stores' cases (stores-equiv/); this is what those can't
// say: two writes in one tick.
import { beforeEach, describe, expect, it, vi } from 'vitest';

async function freshSettings() {
  vi.resetModules();
  const { flush } = await import('solid-js');
  const settings = await import('./settings');
  settings.startSettings();
  flush();
  return { settings, flush };
}
const stored = () => JSON.parse(localStorage.getItem('tpg_settings') ?? '{}');

beforeEach(() => {
  localStorage.clear();
});

describe('the settings store', () => {
  it('counts two writes made in one tick: the second starts from the first, not from what the signal still shows', async () => {
    const { settings, flush } = await freshSettings();
    settings.setSettings({ distanceUnit: 'miles' });
    settings.setSettings({ dateFormat: 'eu' });
    // Nothing shows before the flush; both show after it, and both are stored.
    expect(settings.settings().distanceUnit).toBe('km');
    expect(settings.computeBackendNow()).toBe('wasm');
    flush();
    expect([settings.distanceUnit(), settings.dateFormat()]).toEqual(['miles', 'eu']);
    expect([stored().distanceUnit, stored().dateFormat]).toEqual(['miles', 'eu']);
  });

  it('counts two changes of the map theme made in one tick, and a theme change beside another setting', async () => {
    const { settings, flush } = await freshSettings();
    settings.setMapTheme({ pointSize: 9 });
    settings.setMapTheme({ targetSize: 14 });
    settings.setSettings({ precisionMode: 'fixed' });
    flush();
    expect([settings.mapTheme().pointSize, settings.mapTheme().targetSize, settings.precisionMode()]).toEqual([9, 14, 'fixed']);
    expect([stored().mapTheme.pointSize, stored().mapTheme.targetSize, stored().precisionMode]).toEqual([9, 14, 'fixed']);
  });
});
