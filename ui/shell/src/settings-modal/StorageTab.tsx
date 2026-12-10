// The Settings modal's Storage tab. The inventory and the estimate are @tpg-kit/browser/storage's,
// and scanStorage() takes the site's rules, the shell's and its tools' in order (siteStorageRules(),
// ../site).
import { createSignal, For, onSettled, Show } from 'solid-js';
import {
  scanStorage,
  clearKeys,
  formatBytes,
  type StorageReport,
  type StorageCategory,
  storageEstimate,
} from '@tpg-kit/browser/storage';
import { siteStorageRules } from '../site';

export function StorageTab() {
  const [report, setReport] = createSignal<StorageReport>({ totalBytes: 0, approxQuotaBytes: 1, categories: [] });
  const [origin, setOrigin] = createSignal<{ usage: number; quota: number } | null>(null);
  const [expanded, setExpanded] = createSignal<Set<string>>(new Set());
  // Category id awaiting a second click to confirm a destructive clear.
  const [confirming, setConfirming] = createSignal<string | null>(null);
  // The browser refused the read (site data blocked): said here, where the storage notice sends people.
  const [unreadable, setUnreadable] = createSignal(false);
  let confirmTimer: ReturnType<typeof setTimeout> | undefined;

  function refresh() {
    // A storage that's blocked throws on any read. Caught here: an error nobody catches stops Solid.
    try {
      setReport(scanStorage(siteStorageRules()));
      setUnreadable(false);
    } catch {
      setUnreadable(true);
    }
    void storageEstimate().then(setOrigin);
  }
  onSettled(refresh);

  const ratio = () => Math.min(1, report().totalBytes / report().approxQuotaBytes);
  const barColor = () => {
    const r = ratio();
    if (r >= 0.9) return 'bg-accent-red';
    if (r >= 0.7) return 'bg-accent-orange';
    return 'bg-accent-blue';
  };
  const maxCat = () => report().categories[0]?.bytes ?? 1;
  const reclaimable = () => report().categories.filter(c => c.reclaimable);
  const reclaimableBytes = () => reclaimable().reduce((s, c) => s + c.bytes, 0);

  function toggleExpand(id: string) {
    setExpanded(prev => {
      const next = new Set(prev);
      next.has(id) ? next.delete(id) : next.add(id);
      return next;
    });
  }

  function armConfirm(id: string) {
    setConfirming(id);
    clearTimeout(confirmTimer);
    confirmTimer = setTimeout(() => setConfirming(null), 3000);
  }

  function clearCategory(cat: StorageCategory) {
    if (!cat.reclaimable && confirming() !== cat.id) {
      armConfirm(cat.id);
      return;
    }
    clearTimeout(confirmTimer);
    setConfirming(null);
    clearKeys(cat.keys.map(k => k.key));
    refresh();
  }

  function clearOneKey(key: string) {
    clearKeys([key]);
    refresh();
  }

  function clearAllReclaimable() {
    const keys = reclaimable().flatMap(c => c.keys.map(k => k.key));
    clearKeys(keys);
    refresh();
  }

  return (
    <div class="space-y-4">
      <Show when={unreadable()}>
        <p class="text-xs text-accent-orange">I can't read this browser's storage: it's blocked for this site, so nothing I save here will stick.</p>
      </Show>
      {/* Usage meter */}
      <div>
        <div class="flex items-baseline justify-between mb-1.5">
          <span class="text-sm font-medium text-text-primary">Browser storage used</span>
          <span class="text-xs text-text-muted">
            {formatBytes(report().totalBytes)} <span class="opacity-60">/ ~{formatBytes(report().approxQuotaBytes)}</span>
          </span>
        </div>
        <div class="h-2 rounded-full bg-bg-tertiary overflow-hidden">
          <div class={`h-full rounded-full transition-all ${barColor()}`} style={{ width: `${Math.max(2, ratio() * 100)}%` }} />
        </div>
        <p class="text-xs text-text-muted mt-1.5">
          <Show
            when={ratio() >= 0.7}
            fallback="Settings and small per-tool data. Clear anything you don’t need below."
          >
            <span class="text-accent-orange">
              Storage is nearly full — saves may start failing. Clear caches or large items below to free space.
            </span>
          </Show>
        </p>
        <Show when={origin()}>
          {(o) => (
            <p class="text-xs text-text-muted mt-1">
              Competitions and caches live in IndexedDB — this site uses{' '}
              <span class="text-text-secondary">{formatBytes(o().usage)}</span> of the{' '}
              <span class="text-text-secondary">{formatBytes(o().quota)}</span> the browser allows.
            </p>
          )}
        </Show>
      </div>

      {/* Quick reclaim */}
      <Show when={reclaimableBytes() > 0}>
        <div class="flex items-center justify-between gap-3 px-3 py-2.5 rounded-lg bg-accent-green/5 border border-accent-green/20">
          <div class="min-w-0">
            <div class="text-sm text-text-primary">Free up {formatBytes(reclaimableBytes())}</div>
            <div class="text-xs text-text-muted">Clears caches & remembered panel states. Nothing important is lost.</div>
          </div>
          <button
            class="shrink-0 px-3 py-1.5 rounded-lg text-xs font-medium bg-accent-green/20 text-accent-green hover:bg-accent-green/30 transition-colors"
            onClick={clearAllReclaimable}
          >
            Clear caches
          </button>
        </div>
      </Show>

      {/* Categories */}
      <div class="space-y-1.5">
        <For each={report().categories} fallback={
          <p class="text-sm text-text-muted text-center py-6">No stored data found.</p>
        }>
          {(cat) => (
            <div class="rounded-lg bg-bg-tertiary/40 border border-white/5 overflow-hidden">
              <div class="flex items-center gap-3 px-3 py-2.5">
                <button
                  class="flex-1 min-w-0 text-left"
                  onClick={() => toggleExpand(cat.id)}
                  title="Show individual keys"
                >
                  <div class="flex items-center gap-2">
                    <svg
                      class={`w-3 h-3 text-text-muted shrink-0 transition-transform ${expanded().has(cat.id) ? 'rotate-90' : ''}`}
                      fill="none" stroke="currentColor" viewBox="0 0 24 24"
                    >
                      <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 5l7 7-7 7" />
                    </svg>
                    <span class="text-sm text-text-primary truncate">{cat.label}</span>
                    <Show when={cat.reclaimable}>
                      <span class="shrink-0 text-[9px] uppercase tracking-wider px-1.5 py-0.5 rounded bg-accent-green/15 text-accent-green">Safe</span>
                    </Show>
                    <span class="ml-auto shrink-0 text-xs text-text-muted tabular-nums">{formatBytes(cat.bytes)}</span>
                  </div>
                  {/* Relative-size bar */}
                  <div class="h-1 rounded-full bg-bg-primary/60 overflow-hidden mt-1.5 ml-5">
                    <div
                      class={`h-full rounded-full ${cat.reclaimable ? 'bg-accent-green/50' : 'bg-accent-blue/50'}`}
                      style={{ width: `${Math.max(3, (cat.bytes / maxCat()) * 100)}%` }}
                    />
                  </div>
                </button>
                <button
                  class={`shrink-0 px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                    confirming() === cat.id
                      ? 'bg-accent-red/20 text-accent-red'
                      : 'bg-white/5 text-text-muted hover:text-text-primary hover:bg-white/10'
                  }`}
                  onClick={() => clearCategory(cat)}
                >
                  {confirming() === cat.id ? 'Confirm?' : 'Clear'}
                </button>
              </div>

              {/* Per-key breakdown */}
              <Show when={expanded().has(cat.id)}>
                <div class="px-3 pb-2.5 pt-0.5 space-y-1 border-t border-white/5">
                  <p class="text-xs text-text-muted pt-2 pb-0.5">{cat.description}</p>
                  <For each={cat.keys}>
                    {(k) => (
                      <div class="flex items-center gap-2 group">
                        <span class="font-mono text-[10px] text-text-muted truncate flex-1" title={k.key}>{k.key}</span>
                        <span class="text-[10px] text-text-muted tabular-nums shrink-0">{formatBytes(k.bytes)}</span>
                        <button
                          class="shrink-0 p-1 rounded text-text-muted/50 hover:text-accent-red hover:bg-white/5 transition-colors"
                          onClick={() => clearOneKey(k.key)}
                          title="Remove this key"
                        >
                          <svg class="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12" />
                          </svg>
                        </button>
                      </div>
                    )}
                  </For>
                </div>
              </Show>
            </div>
          )}
        </For>
      </div>

      <p class="text-xs text-text-muted">
        Cleared items free space immediately. Anything still open in the app may be re-saved as you keep working —
        reload the page to be sure it’s gone.
      </p>
    </div>
  );
}
