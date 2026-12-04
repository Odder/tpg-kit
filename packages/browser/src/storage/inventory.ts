// localStorage inventory — powers the Settings → Storage tab.
//
// The app scatters ~90 keys across feature stores with no central registry
// (see each src/stores/*.ts). When the ~5 MB localStorage budget fills up,
// saves start throwing QuotaExceededError and silently failing. This module
// scans every key, buckets it into a human-readable category, and totals the
// bytes so the user can see what's big and reclaim it.
//
// Classification is best-effort and ordered: the first matching rule wins, so
// specific keys/prefixes must come before broad ones. Anything unmatched lands
// in "Other" — nothing is ever hidden from the total.

export interface StorageKeyInfo {
  key: string;
  bytes: number;
}

export interface StorageCategory {
  id: string;
  label: string;
  description: string;
  /** Caches / dev mocks — clearing them loses nothing the app can't rebuild. */
  reclaimable: boolean;
  bytes: number;
  keys: StorageKeyInfo[];
}

export interface StorageReport {
  totalBytes: number;
  /** Browsers don't expose the localStorage cap; ~5 MB is the near-universal value. */
  approxQuotaBytes: number;
  categories: StorageCategory[];
}

export const APPROX_QUOTA_BYTES = 5 * 1024 * 1024;

// localStorage stores UTF-16, so each character is ~2 bytes. We count the key
// name too, since it also occupies quota.
function entryBytes(key: string, value: string): number {
  return (key.length + value.length) * 2;
}

export interface StorageRule {
  id: string;
  label: string;
  description: string;
  reclaimable: boolean;
  test: (key: string) => boolean;
}

// The rules come in: scanStorage(rules). The shell assembles them from the site and its tools,
// in order (first match wins).

const OTHER: Omit<StorageRule, 'test'> = {
  id: 'other',
  label: 'Other',
  description: 'Anything not recognised above. Inspect individual keys before clearing.',
  reclaimable: false,
};

function classify(key: string, rules: readonly StorageRule[]): string {
  for (const rule of rules) {
    if (rule.test(key)) return rule.id;
  }
  return OTHER.id;
}

/** Scan localStorage and produce a categorised, size-sorted report. */
export function scanStorage(rules: readonly StorageRule[]): StorageReport {
  const buckets = new Map<string, StorageKeyInfo[]>();
  let totalBytes = 0;

  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (key == null) continue;
    const value = localStorage.getItem(key) ?? '';
    const bytes = entryBytes(key, value);
    totalBytes += bytes;
    const id = classify(key, rules);
    const list = buckets.get(id) ?? [];
    list.push({ key, bytes });
    buckets.set(id, list);
  }

  const meta = new Map<string, Omit<StorageRule, 'test'>>();
  for (const r of rules) meta.set(r.id, r);
  meta.set(OTHER.id, OTHER);

  const categories: StorageCategory[] = [];
  for (const [id, keys] of buckets) {
    const m = meta.get(id)!;
    keys.sort((a, b) => b.bytes - a.bytes);
    categories.push({
      id,
      label: m.label,
      description: m.description,
      reclaimable: m.reclaimable,
      bytes: keys.reduce((s, k) => s + k.bytes, 0),
      keys,
    });
  }
  categories.sort((a, b) => b.bytes - a.bytes);

  return { totalBytes, approxQuotaBytes: APPROX_QUOTA_BYTES, categories };
}

/** Remove a set of keys. Returns the number of bytes freed (pre-removal sizes). */
export function clearKeys(keys: string[]): number {
  let freed = 0;
  for (const key of keys) {
    const value = localStorage.getItem(key);
    if (value == null) continue;
    freed += entryBytes(key, value);
    try {
      localStorage.removeItem(key);
    } catch {
      // ignore — nothing else we can do
    }
  }
  return freed;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}
