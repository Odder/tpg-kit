// Land is installed by the app (setLandLoader, D31). These pin what the simulations see with and
// without a loader: loadLandPolygon(), fed by the installed loader.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { isPointOnLand, loadLandPolygon, runDistanceSimulation, setLandLoader, type LandCheck } from './simulation';

const midpoints = [
  { lat: 0, lng: 0 },
  { lat: 10, lng: 10 },
];

afterEach(() => {
  setLandLoader(null);
  vi.restoreAllMocks();
});

describe('the land loader', () => {
  it('none installed: land is unknown (null), with one logged error', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await loadLandPolygon()).toBeNull();
    expect(error).toHaveBeenCalledTimes(1);
    expect(isPointOnLand(1, 2, null)).toBe(false);
  });

  it('installed: loadLandPolygon hands back its check, asking it every time', async () => {
    const land: LandCheck = (lat) => lat > 0;
    const load = vi.fn(async () => land);
    setLandLoader(load);
    expect(await loadLandPolygon()).toBe(land);
    expect(await loadLandPolygon()).toBe(land);
    expect(load).toHaveBeenCalledTimes(2);
    expect(isPointOnLand(1, 2, land)).toBe(true);
    expect(isPointOnLand(-1, 2, land)).toBe(false);
  });

  it('a loader that finds no land behaves like none: null, with the error', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    setLandLoader(async () => null);
    expect(await loadLandPolygon()).toBeNull();
    expect(error).toHaveBeenCalledTimes(1);
  });

  it('setLandLoader(null) uninstalls it', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    setLandLoader(async () => () => true);
    setLandLoader(null);
    expect(await loadLandPolygon()).toBeNull();
  });
});

describe('the simulations use the installed land', () => {
  it('all land: every sample is a land sample', async () => {
    setLandLoader(async () => () => true);
    const r = await runDistanceSimulation(midpoints, 300);
    expect(r.samples).toBe(300);
    expect(r.landSamples).toBe(300);
    expect(r.avgLandDistance).toBe(r.avgDistance);
  });

  it('no land: no land samples', async () => {
    setLandLoader(async () => () => false);
    const r = await runDistanceSimulation(midpoints, 300);
    expect(r.landSamples).toBe(0);
    expect(r.avgLandDistance).toBe(Infinity);
  });

  it('none installed: no land samples', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const r = await runDistanceSimulation(midpoints, 300);
    expect(r.landSamples).toBe(0);
  });

  it('includeLand false never asks the loader', async () => {
    const load = vi.fn(async () => () => true);
    setLandLoader(load);
    const r = await runDistanceSimulation(midpoints, 300, undefined, false);
    expect(load).not.toHaveBeenCalled();
    expect(r.landSamples).toBe(0);
  });
});
