// readKvState, in a module of its own so that host-persist doesn't import host-migrate back:
// host-migrate imports host-persist, and the packages have no cycles (docs/architecture.md, "Layers
// and dependency rules").
import { assembleState, readV1KvState, type PersistedHostState } from './host-persist';

/**
 * The host contexts for tools outside the host (Line Heat reads the line
 * generators). Once the host database has taken over (see stores/host-migrate)
 * this reads it — only `configs` is meaningful then, in the older shape;
 * before that, the v1 store.
 */
export async function readKvState(): Promise<PersistedHostState> {
  const { readStoredConfigs } = await import('./host-migrate');
  const configs = await readStoredConfigs();
  if (!configs) return readV1KvState();
  const empty = assembleState({
    configs: [],
    active: null,
    working: null,
    roundTargets: null,
    thread: null,
    roster: null,
    teams: null,
    players: null,
    viewing: null,
    reviews: null,
    exportFormat: null,
    exportSaved: null,
    formulas: null,
    fresh: null,
  });
  return { ...empty, configs, activeId: configs[0]?.id ?? empty.activeId, freshPlaceholderId: null };
}
