import { describe, it, expect } from 'vitest';
import { createRoot, createSignal, flush } from 'solid-js';
import { useVoronoiGate, VORONOI_WARNING_THRESHOLD } from './useVoronoiGate';

function setup(initialWanted: boolean, points: number) {
  return createRoot((dispose) => {
    const [wanted, setWanted] = createSignal(initialWanted);
    const [count, setCount] = createSignal(points);
    const gate = useVoronoiGate({ wanted, setWanted, pointCount: count });
    return { gate, wanted, setCount, dispose };
  });
}

describe('useVoronoiGate', () => {
  it('passes toggles straight through below the threshold', () => {
    const { gate, dispose } = setup(false, 1000);
    expect(gate.active()).toBe(false);
    gate.request(true);
    flush();
    expect(gate.active()).toBe(true);
    expect(gate.warningOpen()).toBe(false);
    gate.request(false);
    flush();
    expect(gate.active()).toBe(false);
    dispose();
  });

  it('stays off on load for huge datasets even when the stored preference is on', () => {
    const { gate, dispose } = setup(true, VORONOI_WARNING_THRESHOLD + 1);
    expect(gate.active()).toBe(false);
    dispose();
  });

  it('opens the warning instead of enabling on huge datasets', () => {
    const { gate, wanted, dispose } = setup(false, VORONOI_WARNING_THRESHOLD + 1);
    gate.request(true);
    flush();
    expect(gate.warningOpen()).toBe(true);
    expect(gate.active()).toBe(false);
    expect(wanted()).toBe(false);

    gate.acceptWarning();
    flush();
    expect(gate.warningOpen()).toBe(false);
    expect(gate.active()).toBe(true);
    dispose();
  });

  it('turning off resets the confirmation — re-enabling asks again', () => {
    const { gate, dispose } = setup(false, VORONOI_WARNING_THRESHOLD + 1);
    gate.request(true);
    flush();
    gate.acceptWarning();
    flush();
    expect(gate.active()).toBe(true);

    gate.request(false);
    flush();
    gate.request(true);
    flush();
    expect(gate.warningOpen()).toBe(true);
    expect(gate.active()).toBe(false);
    dispose();
  });

  it('drops off and re-prompts when the dataset grows past the confirmed size', () => {
    const { gate, setCount, dispose } = setup(false, 60_000);
    gate.request(true);
    flush();
    gate.acceptWarning();
    flush();
    expect(gate.active()).toBe(true);

    // A settings change balloons the dataset — the 60k confirmation doesn't cover it
    setCount(5_000_000);
    flush();
    expect(gate.active()).toBe(false);

    gate.request(true);
    flush();
    expect(gate.warningOpen()).toBe(true);
    gate.acceptWarning();
    flush();
    expect(gate.active()).toBe(true);

    // Shrinking back below the confirmed size keeps it on
    setCount(60_000);
    flush();
    expect(gate.active()).toBe(true);
    dispose();
  });

  it('dismissing the warning leaves voronoi off', () => {
    const { gate, dispose } = setup(false, VORONOI_WARNING_THRESHOLD + 1);
    gate.request(true);
    flush();
    gate.dismissWarning();
    flush();
    expect(gate.warningOpen()).toBe(false);
    expect(gate.active()).toBe(false);
    dispose();
  });

  it('turning off always works without a warning', () => {
    const { gate, dispose } = setup(true, VORONOI_WARNING_THRESHOLD + 1);
    gate.request(false);
    flush();
    expect(gate.warningOpen()).toBe(false);
    expect(gate.active()).toBe(false);
    dispose();
  });
});
