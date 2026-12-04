// Characterisation tests: they pin what the perf timers do today. Where the behaviour looks odd,
// the test says so ("noted") and pins it as it is. A timing from errorThresholdMs logs with
// console.warn, in the error colour (perf.ts says why).
//
// The module keeps its state at module level (perfConfig, the aggregates, the open groups, the
// call records), so every test resets the config and the aggregates, and the call-rate tests use
// names of their own.
import { afterEach, beforeEach, describe, expect, it, type MockInstance, vi } from 'vitest';
import {
  clearAggregates,
  createTrackedDebounce,
  detectExcessiveCalls,
  endGroup,
  getAggregateStats,
  logBatch,
  logEffect,
  logMemo,
  logNetwork,
  logRender,
  logWasm,
  perfConfig,
  printAggregateSummary,
  startGroup,
  startTimer,
  timeAsync,
  timeSync,
} from './perf';

const DEFAULTS = { ...perfConfig };
const TIMING = 'color: #8be9fd';

let log: MockInstance;
let warn: MockInstance;
let error: MockInstance;
let group: MockInstance;
let groupEnd: MockInstance;
let table: MockInstance;

/** performance.now() returns these, one per call (then keeps returning the last). */
function clock(...times: number[]) {
  const spy = vi.spyOn(performance, 'now');
  for (const t of times) spy.mockReturnValueOnce(t);
  spy.mockReturnValue(times[times.length - 1]);
  return spy;
}

beforeEach(() => {
  log = vi.spyOn(console, 'log').mockImplementation(() => {});
  warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  error = vi.spyOn(console, 'error').mockImplementation(() => {});
  group = vi.spyOn(console, 'group').mockImplementation(() => {});
  groupEnd = vi.spyOn(console, 'groupEnd').mockImplementation(() => {});
  table = vi.spyOn(console, 'table').mockImplementation(() => {});
  Object.assign(perfConfig, DEFAULTS);
  clearAggregates();
  log.mockClear();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('perfConfig', () => {
  it('starts enabled, with these thresholds and limits', () => {
    expect(DEFAULTS).toEqual({
      enabled: true,
      logThresholdMs: 1,
      warnThresholdMs: 100,
      errorThresholdMs: 1000,
      enableMemoryTracking: true,
      enableAggregates: true,
      maxAggregateHistory: 100,
      groupDepth: 0,
    });
  });
});

describe('measuring', () => {
  it('timeSync returns what fn returns, logs the duration and records it', () => {
    clock(1000, 1012.5);
    expect(timeSync('TEST', 'step-a', () => 'result-a')).toBe('result-a');
    expect(log).toHaveBeenCalledWith('%c[PERF:TEST] step-a: 12.50ms', TIMING);
    expect(getAggregateStats().get('TEST:step-a')).toMatchObject({ count: 1, totalMs: 12.5, lastMs: 12.5 });
  });

  it('timeSync rethrows what fn throws, and still records the duration', () => {
    clock(1000, 1004);
    expect(() =>
      timeSync('TEST', 'step-a', () => {
        throw new Error('fails');
      }),
    ).toThrow('fails');
    expect(getAggregateStats().get('TEST:step-a')?.lastMs).toBe(4);
  });

  it('timeSync adds details to the line', () => {
    clock(1000, 1004);
    timeSync('TEST', 'step-a', () => 0, { items: 42, mode: 'fast' });
    expect(log).toHaveBeenCalledWith('%c[PERF:TEST] step-a: 4.00ms (items=42, mode=fast)', TIMING);
  });

  it('timeAsync resolves to what fn resolves to, and records the duration', async () => {
    clock(1000, 1050);
    await expect(timeAsync('TEST', 'step-b', async () => 'result-b')).resolves.toBe('result-b');
    expect(log).toHaveBeenCalledWith('%c[PERF:TEST] step-b: 50.00ms', TIMING);
    expect(getAggregateStats().get('TEST:step-b')?.lastMs).toBe(50);
  });

  it('timeAsync rejects with what fn rejects with, and still records the duration', async () => {
    clock(1000, 1002);
    await expect(timeAsync('TEST', 'step-b', async () => Promise.reject(new Error('fails')))).rejects.toThrow('fails');
    expect(getAggregateStats().get('TEST:step-b')?.lastMs).toBe(2);
  });

  it('startTimer: elapsed() reads the time so far, stop() returns the duration and records it', () => {
    clock(1000, 1003, 1008);
    const timer = startTimer('TEST', 'step-c');
    expect(timer.elapsed()).toBe(3);
    expect(getAggregateStats().has('TEST:step-c')).toBe(false);
    expect(timer.stop({ items: 3 })).toBe(8);
    expect(log).toHaveBeenCalledWith('%c[PERF:TEST] step-c: 8.00ms (items=3)', TIMING);
    expect(getAggregateStats().get('TEST:step-c')?.lastMs).toBe(8);
  });

  it('logMemo returns what fn returns and records it under MEMO:', () => {
    clock(1000, 1006);
    expect(logMemo('memo-a', () => 7)).toBe(7);
    expect(log).toHaveBeenCalledWith('%c[PERF:MEMO] memo-a: 6.00ms', 'color: #ff79c6');
    expect(getAggregateStats().get('MEMO:memo-a')?.lastMs).toBe(6);
  });

  it('logEffect logs the start, and the function it returns records the run under EFFECT:', () => {
    clock(1000, 1009);
    const done = logEffect('effect-a', 'signal-a', { items: 2 });
    expect(log).toHaveBeenCalledWith('%c[PERF:EFFECT] effect-a started (triggered by: signal-a)', 'color: #ffb86c', {
      items: 2,
    });
    done();
    expect(log).toHaveBeenCalledWith('%c[PERF:EFFECT] effect-a: 9.00ms (items=2)', 'color: #ffb86c');
    expect(getAggregateStats().get('EFFECT:effect-a')?.lastMs).toBe(9);
  });

  it('logWasm, logNetwork and logRender log and record a duration they are given', () => {
    logWasm('kernel-a', 5);
    logNetwork('fetch-a', 6);
    logRender('layer-a', 7);
    expect(log.mock.calls).toEqual([
      ['%c[PERF:WASM] kernel-a: 5.00ms', 'color: #6272a4; font-weight: bold'],
      ['%c[PERF:NETWORK] fetch-a: 6.00ms', 'color: #8be9fd; font-style: italic'],
      ['%c[PERF:RENDER] layer-a: 7.00ms', 'color: #f8f8f2'],
    ]);
    const stats = getAggregateStats();
    expect([...stats.keys()]).toEqual(['WASM:kernel-a', 'NETWORK:fetch-a', 'RENDER:layer-a']);
    expect([...stats.values()].map((s) => s.lastMs)).toEqual([5, 6, 7]);
  });

  it('logBatch adds the item count and the time per item', () => {
    logBatch('batch-a', 4, 10, { mode: 'fast' });
    logBatch('batch-b', 0, 10);
    expect(log.mock.calls).toEqual([
      ['%c[PERF:BATCH] batch-a: 10.00ms (items=4, perItem=2.50ms, mode=fast)', 'color: #50fa7b'],
      ['%c[PERF:BATCH] batch-b: 10.00ms (items=0, perItem=0μs)', 'color: #50fa7b'],
    ]);
    expect(getAggregateStats().get('BATCH:batch-a')?.lastMs).toBe(10);
  });
});

describe('log levels and formatting', () => {
  it('below logThresholdMs: no line, but the duration is still recorded', () => {
    logWasm('kernel-a', 0.5);
    expect(log).not.toHaveBeenCalled();
    expect(getAggregateStats().get('WASM:kernel-a')?.lastMs).toBe(0.5);
  });

  it('a duration exactly at logThresholdMs is logged; the threshold is "below it, no line" (<, not <=)', () => {
    logWasm('kernel-at', 1);
    logWasm('kernel-under', 0.999);
    expect(log.mock.calls).toEqual([['%c[PERF:WASM] kernel-at: 1.00ms', 'color: #6272a4; font-weight: bold']]);
  });

  it('logMemo and logEffect check the threshold themselves too: exactly at it is logged (>=, not >)', () => {
    clock(1000, 1001, 2000, 2001, 3000, 3000.5, 4000, 4000.5);
    logMemo('memo-at', () => 0);
    logEffect('effect-at')();
    logMemo('memo-under', () => 0);
    logEffect('effect-under')();
    const lines = log.mock.calls.map((c) => c[0]).filter((l) => !String(l).includes('started'));
    expect(lines).toEqual(['%c[PERF:MEMO] memo-at: 1.00ms', '%c[PERF:EFFECT] effect-at: 1.00ms']);
  });

  it('console.log below warnThresholdMs, console.warn from it, and from errorThresholdMs too, in the error colour', () => {
    clock(0, 99, 0, 100, 0, 1000);
    timeSync('TEST', 'a', () => 0);
    timeSync('TEST', 'b', () => 0);
    timeSync('TEST', 'c', () => 0);
    expect(log).toHaveBeenCalledWith('%c[PERF:TEST] a: 99.00ms', TIMING);
    expect(warn.mock.calls).toEqual([
      ['%c[PERF:TEST] b: 100.00ms', 'color: #f1fa8c; font-weight: bold'],
      ['%c[PERF:TEST] c: 1.00s', 'color: #ff5555; font-weight: bold'],
    ]);
    expect(error).not.toHaveBeenCalled();
  });

  it('a given colour wins over the level colour, but not over the level', () => {
    logWasm('kernel-a', 150);
    expect(warn).toHaveBeenCalledWith('%c[PERF:WASM] kernel-a: 150.00ms', 'color: #6272a4; font-weight: bold');
  });

  it('formats durations as μs below 1 ms, ms below 1 s, then s', () => {
    perfConfig.logThresholdMs = 0;
    logRender('a', 0.25);
    logRender('b', 999);
    logRender('c', 1500);
    expect([...log.mock.calls, ...warn.mock.calls, ...error.mock.calls].map((c) => c[0])).toEqual([
      '%c[PERF:RENDER] a: 250μs',
      '%c[PERF:RENDER] b: 999.00ms',
      '%c[PERF:RENDER] c: 1.50s',
    ]);
  });

  it('adds the heap size to slow lines when performance.memory exists (Chrome only)', () => {
    Object.defineProperty(performance, 'memory', {
      configurable: true,
      value: { usedJSHeapSize: 50 * 1024 * 1024, totalJSHeapSize: 200 * 1024 * 1024 },
    });
    try {
      logWasm('kernel-a', 50);
      logWasm('kernel-b', 150);
      perfConfig.enableMemoryTracking = false;
      logWasm('kernel-c', 150);
    } finally {
      delete (performance as unknown as { memory?: unknown }).memory;
    }
    expect(log).toHaveBeenCalledWith('%c[PERF:WASM] kernel-a: 50.00ms', expect.any(String));
    expect(warn.mock.calls.map((c) => c[0])).toEqual(['%c[PERF:WASM] kernel-b: 150.00ms [Heap: 50/200MB]', '%c[PERF:WASM] kernel-c: 150.00ms']);
  });
});

describe('aggregates', () => {
  it('count, total, min, max, average, last and the history, per category:name', () => {
    logWasm('kernel-a', 4);
    logWasm('kernel-a', 10);
    logWasm('kernel-a', 7);
    expect(getAggregateStats().get('WASM:kernel-a')).toMatchObject({
      count: 3,
      totalMs: 21,
      minMs: 4,
      maxMs: 10,
      avgMs: 7,
      lastMs: 7,
      history: [4, 10, 7],
    });
  });

  it('keeps the last maxAggregateHistory durations, but counts them all', () => {
    perfConfig.maxAggregateHistory = 2;
    for (const ms of [1, 2, 3, 4]) logWasm('kernel-a', ms);
    expect(getAggregateStats().get('WASM:kernel-a')).toMatchObject({ count: 4, totalMs: 10, history: [3, 4] });
  });

  it('stamps the first and last call with Date.now()', () => {
    vi.useFakeTimers({ toFake: ['Date'], now: 1_700_000_000_000 });
    logWasm('kernel-a', 2);
    vi.setSystemTime(1_700_000_005_000);
    logWasm('kernel-a', 2);
    expect(getAggregateStats().get('WASM:kernel-a')).toMatchObject({
      firstCall: 1_700_000_000_000,
      lastCall: 1_700_000_005_000,
    });
  });

  it('getAggregateStats returns a new Map, whose stats objects are the live ones (noted)', () => {
    logWasm('kernel-a', 2);
    const stats = getAggregateStats();
    stats.delete('WASM:kernel-a');
    expect(getAggregateStats().has('WASM:kernel-a')).toBe(true);
    const live = getAggregateStats().get('WASM:kernel-a');
    logWasm('kernel-a', 2);
    expect(live?.count).toBe(2);
  });

  it('records nothing when enableAggregates is off', () => {
    perfConfig.enableAggregates = false;
    clock(1000, 1005);
    timeSync('TEST', 'step-a', () => 0);
    logWasm('kernel-a', 5);
    expect(getAggregateStats().size).toBe(0);
    expect(log).toHaveBeenCalledTimes(2); // the lines are still logged
  });

  it('clearAggregates empties them and says so', () => {
    logWasm('kernel-a', 2);
    log.mockClear();
    clearAggregates();
    expect(getAggregateStats().size).toBe(0);
    expect(log).toHaveBeenCalledWith('%c[PERF] Aggregate statistics cleared', 'color: #50fa7b');
  });

  it('printAggregateSummary prints a table, the largest total first', () => {
    logWasm('kernel-a', 2);
    logWasm('kernel-b', 1500);
    logWasm('kernel-a', 4);
    printAggregateSummary();
    expect(group).toHaveBeenCalledWith('%c[PERF:SUMMARY] Aggregate Statistics', 'color: #50fa7b');
    expect(table).toHaveBeenCalledTimes(1);
    const rows = table.mock.calls[0][0] as Record<string, Record<string, unknown>>;
    expect(Object.keys(rows)).toEqual(['WASM:kernel-b', 'WASM:kernel-a']);
    expect(rows['WASM:kernel-a']).toEqual({
      Count: 2,
      Total: '6.00ms',
      Avg: '3.00ms',
      Min: '2.00ms',
      Max: '4.00ms',
      Last: '4.00ms',
    });
    expect(groupEnd).toHaveBeenCalledTimes(1);
  });
});

describe('groups', () => {
  it('indent and label the lines inside them; endGroup prints the total', () => {
    startGroup('group-a');
    expect(group).toHaveBeenCalledWith('%c[PERF:GROUP] group-a', 'color: #bd93f9; font-weight: bold');
    expect(perfConfig.groupDepth).toBe(1);
    logWasm('kernel-a', 5);
    endGroup(12);
    expect(log.mock.calls).toEqual([
      ['  %c[PERF:WASM] [group-a] kernel-a: 5.00ms', 'color: #6272a4; font-weight: bold'],
      ['%c└─ Total: 12.00ms', 'color: #bd93f9; font-weight: bold'],
    ]);
    expect(groupEnd).toHaveBeenCalledTimes(1);
    expect(perfConfig.groupDepth).toBe(0);
  });

  it('endGroup without a duration prints no total, and the depth never goes below 0', () => {
    endGroup();
    expect(log).not.toHaveBeenCalled();
    expect(groupEnd).toHaveBeenCalledTimes(1);
    expect(perfConfig.groupDepth).toBe(0);
  });

  it('endGroup with a duration but no group open prints no total, still closes a console group (noted), and leaves the next group as usual', () => {
    endGroup(12);
    expect(log).not.toHaveBeenCalled(); // no group, so no "└─ Total" line, though a duration was given
    expect(groupEnd).toHaveBeenCalledTimes(1);
    expect(perfConfig.groupDepth).toBe(0);
    startGroup('group-a');
    logWasm('kernel-a', 5);
    endGroup(7);
    expect(log.mock.calls).toEqual([
      ['  %c[PERF:WASM] [group-a] kernel-a: 5.00ms', 'color: #6272a4; font-weight: bold'],
      ['%c└─ Total: 7.00ms', 'color: #bd93f9; font-weight: bold'],
    ]);
    expect(perfConfig.groupDepth).toBe(0);
  });
});

describe('perfConfig.enabled = false', () => {
  beforeEach(() => {
    perfConfig.enabled = false;
  });

  it('timeSync, timeAsync and logMemo just run fn: no clock, no line, no record', async () => {
    const now = vi.spyOn(performance, 'now');
    expect(timeSync('TEST', 'step-a', () => 1)).toBe(1);
    await expect(timeAsync('TEST', 'step-b', async () => 2)).resolves.toBe(2);
    expect(logMemo('memo-a', () => 3)).toBe(3);
    expect(now).not.toHaveBeenCalled();
    expect(log).not.toHaveBeenCalled();
    expect(getAggregateStats().size).toBe(0);
  });

  it('logEffect returns a function that does nothing; groups do nothing', () => {
    logEffect('effect-a')();
    startGroup('group-a');
    endGroup(5);
    expect(log).not.toHaveBeenCalled();
    expect(group).not.toHaveBeenCalled();
    expect(groupEnd).not.toHaveBeenCalled();
    expect(getAggregateStats().size).toBe(0);
  });

  it('startTimer and the log helpers still record aggregates, without a line (noted)', () => {
    clock(1000, 1004);
    expect(startTimer('TEST', 'step-c').stop()).toBe(4);
    logWasm('kernel-a', 5);
    logNetwork('fetch-a', 6);
    logRender('layer-a', 7);
    logBatch('batch-a', 2, 8);
    expect(log).not.toHaveBeenCalled();
    expect([...getAggregateStats().keys()]).toEqual(['TEST:step-c', 'WASM:kernel-a', 'NETWORK:fetch-a', 'RENDER:layer-a', 'BATCH:batch-a']);
  });
});

describe('detectExcessiveCalls', () => {
  it('returns true once the calls in the last second reach the threshold, and warns once', () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout'], now: 1_700_000_000_000 });
    expect(detectExcessiveCalls('calls-a', 3)).toBe(false);
    expect(detectExcessiveCalls('calls-a', 3)).toBe(false);
    expect(detectExcessiveCalls('calls-a', 3)).toBe(true);
    expect(error).toHaveBeenCalledWith(
      '%c[PERF:WARNING] "calls-a" called 3 times in last second! Possible infinite loop or excessive re-renders.',
      'color: #ff5555; font-weight: bold',
    );
    expect(detectExcessiveCalls('calls-a', 3)).toBe(false); // already warned
    vi.advanceTimersByTime(5000); // the warning resets after 5 s
    expect(detectExcessiveCalls('calls-a', 1)).toBe(true);
    expect(error).toHaveBeenCalledTimes(2);
  });

  it('only counts the calls of the last second', () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout'], now: 1_700_000_000_000 });
    expect(detectExcessiveCalls('calls-b', 2)).toBe(false);
    vi.advanceTimersByTime(1000);
    expect(detectExcessiveCalls('calls-b', 2)).toBe(false);
    expect(detectExcessiveCalls('calls-b', 2)).toBe(true);
  });
});

describe('createTrackedDebounce', () => {
  it('calls fn once, delayMs after the last call, with the last arguments, and logs the burst', () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'], now: 1_700_000_000_000 });
    clock(1000, 1003);
    const fn = vi.fn((...args: unknown[]) => args.length);
    const debounced = createTrackedDebounce('debounced-a', fn, 100);
    expect(debounced('a')).toBeUndefined(); // the wrapper returns nothing, not fn's result (noted)
    debounced('b', 'c');
    vi.advanceTimersByTime(99);
    expect(fn).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(fn).toHaveBeenCalledTimes(1);
    expect(fn).toHaveBeenCalledWith('b', 'c');
    expect(log).toHaveBeenCalledWith('%c[PERF:DEBOUNCED] debounced-a: 3.00ms (debouncedCalls=2, timeSinceLastFlush=100ms)', TIMING);
    expect(getAggregateStats().size).toBe(0); // it logs, but records no aggregate
  });

  it('a second burst counts only its own calls, and times since the first flush', () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'], now: 1_700_000_000_000 });
    clock(1000, 1003, 2000, 2005);
    const fn = vi.fn((...args: unknown[]) => args.length);
    const debounced = createTrackedDebounce('debounced-b', fn, 100);
    debounced('a');
    debounced('b');
    vi.advanceTimersByTime(100); // the first flush, 100 ms after creation
    vi.advanceTimersByTime(400);
    debounced('c');
    vi.advanceTimersByTime(50);
    debounced('d');
    debounced('e');
    vi.advanceTimersByTime(99);
    expect(fn).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1); // the second flush, 550 ms after the first
    expect(fn.mock.calls).toEqual([['b'], ['e']]);
    expect(log.mock.calls).toEqual([
      ['%c[PERF:DEBOUNCED] debounced-b: 3.00ms (debouncedCalls=2, timeSinceLastFlush=100ms)', TIMING],
      ['%c[PERF:DEBOUNCED] debounced-b: 5.00ms (debouncedCalls=3, timeSinceLastFlush=550ms)', TIMING],
    ]);
  });
});
