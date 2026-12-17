/**
 * Performance logging utility for identifying performance bottlenecks.
 *
 * Features:
 * - Automatic timing of function execution
 * - Aggregate statistics for batch operations
 * - Warning thresholds for slow operations
 * - Memory tracking (when available)
 * - Grouped/nested timing
 * - Effect tracking for Solid.js reactivity
 */

// Configuration - can be adjusted via console
export const perfConfig = {
  enabled: true,
  logThresholdMs: 1, // Only log operations taking longer than this
  warnThresholdMs: 100, // Log warnings for operations taking longer than this
  errorThresholdMs: 1000, // Log errors for operations taking longer than this
  enableMemoryTracking: true,
  enableAggregates: true,
  maxAggregateHistory: 100, // Keep last N measurements for aggregates
  groupDepth: 0, // Current nesting level
};

// Aggregate statistics storage
interface AggregateStats {
  count: number;
  totalMs: number;
  minMs: number;
  maxMs: number;
  avgMs: number;
  lastMs: number;
  history: number[];
  firstCall: number;
  lastCall: number;
}

const aggregates = new Map<string, AggregateStats>();
const activeGroups: string[] = [];

// Color codes for console
const colors = {
  timing: 'color: #8be9fd',
  warn: 'color: #f1fa8c; font-weight: bold',
  error: 'color: #ff5555; font-weight: bold',
  group: 'color: #bd93f9; font-weight: bold',
  aggregate: 'color: #50fa7b',
  effect: 'color: #ffb86c',
  memo: 'color: #ff79c6',
  wasm: 'color: #6272a4; font-weight: bold',
  network: 'color: #8be9fd; font-style: italic',
  render: 'color: #f8f8f2',
};

/**
 * Get current memory usage in MB (if available)
 */
function getMemoryUsage(): { used: number; total: number } | null {
  if (!perfConfig.enableMemoryTracking) return null;

  const memory = (performance as unknown as { memory?: { usedJSHeapSize: number; totalJSHeapSize: number } }).memory;
  if (memory) {
    return {
      used: Math.round((memory.usedJSHeapSize / 1024 / 1024) * 100) / 100,
      total: Math.round((memory.totalJSHeapSize / 1024 / 1024) * 100) / 100,
    };
  }
  return null;
}

/**
 * Format duration for logging
 */
function formatDuration(ms: number): string {
  if (ms < 1) return `${(ms * 1000).toFixed(0)}μs`;
  if (ms < 1000) return `${ms.toFixed(2)}ms`;
  return `${(ms / 1000).toFixed(2)}s`;
}

/**
 * Get appropriate color based on duration
 */
function getColorForDuration(ms: number): string {
  if (ms >= perfConfig.errorThresholdMs) return colors.error;
  if (ms >= perfConfig.warnThresholdMs) return colors.warn;
  return colors.timing;
}

/**
 * Log a performance measurement
 */
function logMeasurement(category: string, name: string, durationMs: number, details?: Record<string, unknown>, color?: string): void {
  if (!perfConfig.enabled) return;
  if (durationMs < perfConfig.logThresholdMs) return;

  const indent = '  '.repeat(perfConfig.groupDepth);
  const prefix = activeGroups.length > 0 ? `[${activeGroups[activeGroups.length - 1]}] ` : '';
  const effectiveColor = color || getColorForDuration(durationMs);

  let message = `${indent}%c[PERF:${category}] ${prefix}${name}: ${formatDuration(durationMs)}`;

  if (details) {
    const detailStr = Object.entries(details)
      .map(([k, v]) => `${k}=${typeof v === 'number' ? v.toLocaleString('en-US') : v}`)
      .join(', ');
    message += ` (${detailStr})`;
  }

  const memory = getMemoryUsage();
  if (memory && durationMs >= perfConfig.warnThresholdMs) {
    message += ` [Heap: ${memory.used}/${memory.total}MB]`;
  }

  // From errorThresholdMs a timing keeps the error colour but logs as a warning: a slow
  // timing is not an error, and console.error failed a page's "no console errors" check now and then.
  if (durationMs >= perfConfig.errorThresholdMs) {
    console.warn(message, effectiveColor);
  } else if (durationMs >= perfConfig.warnThresholdMs) {
    console.warn(message, effectiveColor);
  } else {
    console.log(message, effectiveColor);
  }
}

/**
 * Update aggregate statistics for a named operation
 */
function updateAggregate(name: string, durationMs: number): void {
  if (!perfConfig.enableAggregates) return;

  let stats = aggregates.get(name);
  if (!stats) {
    stats = {
      count: 0,
      totalMs: 0,
      minMs: Infinity,
      maxMs: 0,
      avgMs: 0,
      lastMs: 0,
      history: [],
      firstCall: Date.now(),
      lastCall: Date.now(),
    };
    aggregates.set(name, stats);
  }

  stats.count++;
  stats.totalMs += durationMs;
  stats.minMs = Math.min(stats.minMs, durationMs);
  stats.maxMs = Math.max(stats.maxMs, durationMs);
  stats.avgMs = stats.totalMs / stats.count;
  stats.lastMs = durationMs;
  stats.lastCall = Date.now();

  stats.history.push(durationMs);
  if (stats.history.length > perfConfig.maxAggregateHistory) {
    stats.history.shift();
  }
}

/**
 * Time a synchronous function execution
 */
export function timeSync<T>(category: string, name: string, fn: () => T, details?: Record<string, unknown>): T {
  if (!perfConfig.enabled) return fn();

  const start = performance.now();
  try {
    return fn();
  } finally {
    const duration = performance.now() - start;
    logMeasurement(category, name, duration, details);
    updateAggregate(`${category}:${name}`, duration);
  }
}

/**
 * Time an async function execution
 */
export async function timeAsync<T>(category: string, name: string, fn: () => Promise<T>, details?: Record<string, unknown>): Promise<T> {
  if (!perfConfig.enabled) return fn();

  const start = performance.now();
  try {
    return await fn();
  } finally {
    const duration = performance.now() - start;
    logMeasurement(category, name, duration, details);
    updateAggregate(`${category}:${name}`, duration);
  }
}

/**
 * Create a timer that can be stopped later
 */
export function startTimer(category: string, name: string) {
  const start = performance.now();
  return {
    stop(details?: Record<string, unknown>) {
      const duration = performance.now() - start;
      logMeasurement(category, name, duration, details);
      updateAggregate(`${category}:${name}`, duration);
      return duration;
    },
    elapsed() {
      return performance.now() - start;
    },
  };
}

/**
 * Start a group of related operations
 */
export function startGroup(name: string): void {
  if (!perfConfig.enabled) return;
  activeGroups.push(name);
  perfConfig.groupDepth++;
  console.group(`%c[PERF:GROUP] ${name}`, colors.group);
}

/**
 * End the current group
 */
export function endGroup(durationMs?: number): void {
  if (!perfConfig.enabled) return;
  const groupName = activeGroups.pop();
  perfConfig.groupDepth = Math.max(0, perfConfig.groupDepth - 1);

  if (durationMs !== undefined && groupName) {
    console.log(`%c└─ Total: ${formatDuration(durationMs)}`, colors.group);
  }
  console.groupEnd();
}

/**
 * Log when a Solid.js effect runs
 */
export function logEffect(name: string, triggeredBy?: string, details?: Record<string, unknown>): () => void {
  if (!perfConfig.enabled) return () => {};

  const start = performance.now();
  const triggerInfo = triggeredBy ? ` (triggered by: ${triggeredBy})` : '';
  console.log(`%c[PERF:EFFECT] ${name} started${triggerInfo}`, colors.effect, details || '');

  return () => {
    const duration = performance.now() - start;
    if (duration >= perfConfig.logThresholdMs) {
      logMeasurement('EFFECT', name, duration, details, colors.effect);
    }
    updateAggregate(`EFFECT:${name}`, duration);
  };
}

/**
 * Log when a Solid.js memo is recalculated
 */
export function logMemo<T>(name: string, fn: () => T, details?: Record<string, unknown>): T {
  if (!perfConfig.enabled) return fn();

  const start = performance.now();
  try {
    return fn();
  } finally {
    const duration = performance.now() - start;
    if (duration >= perfConfig.logThresholdMs) {
      logMeasurement('MEMO', name, duration, details, colors.memo);
    }
    updateAggregate(`MEMO:${name}`, duration);
  }
}

/**
 * Log WASM operations with special formatting
 */
export function logWasm(operation: string, durationMs: number, details?: Record<string, unknown>): void {
  logMeasurement('WASM', operation, durationMs, details, colors.wasm);
  updateAggregate(`WASM:${operation}`, durationMs);
}

/**
 * Log network operations
 */
export function logNetwork(operation: string, durationMs: number, details?: Record<string, unknown>): void {
  logMeasurement('NETWORK', operation, durationMs, details, colors.network);
  updateAggregate(`NETWORK:${operation}`, durationMs);
}

/**
 * Log render operations (for map layers, etc.)
 */
export function logRender(component: string, durationMs: number, details?: Record<string, unknown>): void {
  logMeasurement('RENDER', component, durationMs, details, colors.render);
  updateAggregate(`RENDER:${component}`, durationMs);
}

/**
 * Log batch/aggregate operations
 */
export function logBatch(operation: string, itemCount: number, durationMs: number, extraDetails?: Record<string, unknown>): void {
  const perItemMs = itemCount > 0 ? durationMs / itemCount : 0;
  const details = {
    items: itemCount,
    perItem: `${formatDuration(perItemMs)}`,
    ...extraDetails,
  };
  logMeasurement('BATCH', operation, durationMs, details, colors.aggregate);
  updateAggregate(`BATCH:${operation}`, durationMs);
}

/**
 * Get aggregate statistics for analysis
 */
export function getAggregateStats(): Map<string, AggregateStats> {
  return new Map(aggregates);
}

/**
 * Print a summary of all aggregate statistics
 */
export function printAggregateSummary(): void {
  console.group('%c[PERF:SUMMARY] Aggregate Statistics', colors.aggregate);

  const sorted = [...aggregates.entries()].sort((a, b) => b[1].totalMs - a[1].totalMs);

  console.table(
    Object.fromEntries(
      sorted.map(([name, stats]) => [
        name,
        {
          'Count': stats.count,
          'Total': formatDuration(stats.totalMs),
          'Avg': formatDuration(stats.avgMs),
          'Min': formatDuration(stats.minMs),
          'Max': formatDuration(stats.maxMs),
          'Last': formatDuration(stats.lastMs),
        },
      ]),
    ),
  );

  console.groupEnd();
}

/**
 * Clear all aggregate statistics
 */
export function clearAggregates(): void {
  aggregates.clear();
  console.log('%c[PERF] Aggregate statistics cleared', colors.aggregate);
}

/**
 * Detect potential infinite loops or excessive re-renders
 */
const recentCalls = new Map<string, { times: number[]; warned: boolean }>();

export function detectExcessiveCalls(name: string, thresholdPerSecond = 10): boolean {
  const now = Date.now();
  let record = recentCalls.get(name);

  if (!record) {
    record = { times: [], warned: false };
    recentCalls.set(name, record);
  }

  // Clean old entries
  record.times = record.times.filter((t) => now - t < 1000);
  record.times.push(now);

  const callsPerSecond = record.times.length;

  if (callsPerSecond >= thresholdPerSecond && !record.warned) {
    console.error(
      `%c[PERF:WARNING] "${name}" called ${callsPerSecond} times in last second! ` + `Possible infinite loop or excessive re-renders.`,
      colors.error,
    );
    record.warned = true;

    // Reset warning after 5 seconds
    setTimeout(() => {
      const r = recentCalls.get(name);
      if (r) r.warned = false;
    }, 5000);

    return true;
  }

  return false;
}

/**
 * Create a debounced version of a performance-logged function
 * Useful for tracking how often expensive operations are being called
 */
export function createTrackedDebounce<T extends (...args: unknown[]) => unknown>(name: string, fn: T, delayMs: number): T {
  let timeoutId: ReturnType<typeof setTimeout> | null = null;
  let callCount = 0;
  let lastFlush = Date.now();

  return ((...args: unknown[]) => {
    callCount++;

    if (timeoutId) {
      clearTimeout(timeoutId);
    }

    timeoutId = setTimeout(() => {
      const start = performance.now();
      const result = fn(...args);
      const duration = performance.now() - start;

      const timeSinceLastFlush = Date.now() - lastFlush;
      logMeasurement('DEBOUNCED', name, duration, {
        debouncedCalls: callCount,
        timeSinceLastFlush: `${timeSinceLastFlush}ms`,
      });

      callCount = 0;
      lastFlush = Date.now();

      return result;
    }, delayMs);
  }) as T;
}
