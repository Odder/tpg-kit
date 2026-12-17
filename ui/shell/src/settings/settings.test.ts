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
    settings.setSettings({ pickedUnit: 'miles' });
    settings.setSettings({ dateFormat: 'eu' });
    // Nothing shows before the flush; both show after it, and both are stored.
    expect(settings.distanceUnit()).toBe('km');
    expect(settings.computeBackendNow()).toBe('wasm');
    flush();
    expect([settings.distanceUnit(), settings.dateFormat()]).toEqual(['miles', 'eu']);
    expect([stored().pickedUnit, stored().dateFormat]).toEqual(['miles', 'eu']);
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

describe('which unit distances show in', () => {
  /** A page about one TPG, mounted: `unit` is what its TPG uses, and the page can be left. */
  async function tpgPage(settings: typeof import('./settings'), unit: () => 'km' | 'miles' | 'smoots' | undefined) {
    const { createRoot, flush } = await import('solid-js');
    const leave = createRoot((dispose) => {
      settings.useTpgUnit(unit);
      return dispose;
    });
    flush();
    return () => {
      leave();
      flush();
    };
  }

  it("is km until someone says otherwise, then the page's TPG's, and km again once it's left", async () => {
    const { settings } = await freshSettings();
    expect(settings.formatDistance(100)).toBe('100 km');
    const leave = await tpgPage(settings, () => 'miles');
    expect(settings.formatDistance(100)).toBe('62.1 mi');
    expect([settings.distanceUnit(), settings.distanceFormat().unit, settings.getDistanceUnitLabel()]).toEqual(['miles', 'miles', 'mi']);
    leave();
    expect(settings.formatDistance(100)).toBe('100 km');
  });

  it("is the user's pick wherever they are, km too, and the TPG's again when they go back to Automatic", async () => {
    const { settings, flush } = await freshSettings();
    await tpgPage(settings, () => 'miles');
    settings.setSettings({ pickedUnit: 'km' });
    flush();
    expect(settings.distanceUnit()).toBe('km');
    settings.setSettings({ pickedUnit: undefined });
    flush();
    expect(settings.distanceUnit()).toBe('miles');
    expect(stored()).not.toHaveProperty('pickedUnit');
  });

  it('is what a field shows and what’s typed in it', async () => {
    const { settings, flush } = await freshSettings();
    settings.setSettings({ pickedUnit: 'miles' });
    flush();
    expect(settings.displayFromKm(settings.kmFromDisplay(500))).toBe(500);
    expect(settings.displayFromKm(500)).toBe(310.686);
    settings.setSettings({ pickedUnit: 'km' });
    flush();
    expect([settings.displayFromKm(500), settings.displayFromKm(0.5)]).toEqual([500, 0.5]);
  });

  it('is the newer page’s while two overlap, whichever goes first, and km for a TPG that says nothing', async () => {
    const { settings } = await freshSettings();
    const leaveFirst = await tpgPage(settings, () => 'miles');
    const leaveSecond = await tpgPage(settings, () => undefined);
    expect(settings.distanceUnit()).toBe('km');
    leaveFirst();
    expect(settings.distanceUnit()).toBe('km');
    leaveSecond();
    await tpgPage(settings, () => 'smoots');
    expect(settings.distanceUnit()).toBe('smoots');
  });

  it('a km saved before picks were kept is nobody’s pick; miles and smoots carry over', async () => {
    const load = async (value: object) => {
      localStorage.setItem('tpg_settings', JSON.stringify(value));
      return (await freshSettings()).settings.settings().pickedUnit;
    };
    expect(await load({ distanceUnit: 'km', dateFormat: 'eu' })).toBeUndefined();
    expect(await load({ distanceUnit: 'miles' })).toBe('miles');
    expect(await load({ distanceUnit: 'smoots' })).toBe('smoots');
    expect(await load({ pickedUnit: 'km' })).toBe('km');
  });
});
