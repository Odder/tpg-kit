// @tpg-kit/browser/storage: the fail-soft key-value store (IndexedDB `tpg-kv`, then localStorage,
// then memory) and the Storage tab's localStorage inventory.

export {
  kvBackend,
  kvGet,
  kvGetAll,
  kvRemove,
  kvSet,
  requestPersistence,
  storageEstimate,
  type KvBackend,
} from './kv';
export {
  APPROX_QUOTA_BYTES,
  clearKeys,
  formatBytes,
  scanStorage,
  type StorageCategory,
  type StorageKeyInfo,
  type StorageReport,
  type StorageRule,
} from './inventory';
