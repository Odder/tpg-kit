// The local CSV folder as the Settings modal's cases see it. File System Access can't run in jsdom,
// and the folder module has its own tests (@tpg-kit/browser/players), so the modal and the players
// facade load this module in its place, as @tpg-kit/browser/players' local-folder exports (the
// equivalence test's vi.doMock), its name and status Readables, as there.
// Listing, loading and the cache are the stores' fake (../stores-equiv/fake-local-folder.test-utils.ts),
// each call logged to the case as well. pickFolder, requestFolderPermission and disconnectFolder do
// to the name and status what the real ones do, answer as
// `folder` says, and can be held until a later step releases them (the busy state).
import { createReadable, type Readable } from '@tpg-kit/base';
import * as stores from '../stores-equiv/fake-local-folder.test-utils';

export { control, isLocalId, LocalFolderError, loadLocalPlayerPoints, localIdToName } from '../stores-equiv/fake-local-folder.test-utils';

export type FolderStatus = 'unsupported' | 'disconnected' | 'needs-permission' | 'connected';

const name = createReadable<string | null>(null);
const status = createReadable<FolderStatus>('disconnected');
export const localFolderName: Readable<string | null> = { get: name.get, subscribe: name.subscribe };
export const localFolderStatus: Readable<FolderStatus> = { get: status.get, subscribe: status.subscribe };

let log: (line: string) => void = () => {};
let picker: 'pick' | 'cancel' | 'fail' = 'pick';
let permission: 'grant' | 'deny' = 'grant';
let hold = false;
let held: (() => void)[] = [];
const wait = () => (hold ? new Promise<void>((resolve) => held.push(resolve)) : Promise.resolve());

export async function listLocalPlayers(forceRefresh = false): ReturnType<typeof stores.listLocalPlayers> {
  log(`listLocalPlayers(${forceRefresh})`);
  return stores.listLocalPlayers(forceRefresh);
}
export function clearLocalCache(): void {
  log('clearLocalCache()');
  stores.clearLocalCache();
}

export async function pickFolder(): Promise<boolean> {
  log('pickFolder()');
  await wait();
  if (picker === 'fail') throw new Error('The folder picker failed.');
  if (picker === 'cancel') return false;
  clearLocalCache();
  name.set('players-folder');
  status.set('connected');
  return true;
}
export async function requestFolderPermission(): Promise<boolean> {
  log('requestFolderPermission()');
  await wait();
  const ok = permission === 'grant';
  status.set(ok ? 'connected' : 'needs-permission');
  return ok;
}
export async function disconnectFolder(): Promise<void> {
  log('disconnectFolder()');
  await wait();
  clearLocalCache();
  name.set(null);
  status.set('disconnected');
}

export const folder = {
  /** The folder as the page finds it, and how the next picker and permission prompt answer. */
  set(next: { status?: FolderStatus; name?: string | null; picker?: typeof picker; permission?: typeof permission; hold?: boolean }) {
    if (next.name !== undefined) name.set(next.name);
    if (next.status) status.set(next.status);
    if (next.picker) picker = next.picker;
    if (next.permission) permission = next.permission;
    if (next.hold !== undefined) hold = next.hold;
  },
  /** Where each call is logged (the case's log). */
  onCall(fn: (line: string) => void) {
    log = fn;
  },
  /** Let every held call go on. */
  release() {
    const go = held;
    held = [];
    for (const resolve of go) resolve();
  },
};
