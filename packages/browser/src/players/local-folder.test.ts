// The local folder's state as Readables: the code's own behaviour. players.golden.test.ts pins
// every status sequence against the recording.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { clearPlatform, installPlatform } from '../golden.test-utils';
import { cloneHandles, fakeFolder } from './players.golden.test-utils';

const g = globalThis as { window?: unknown };
const settle = async () => {
  for (let i = 0; i < 40; i++) await new Promise<void>((r) => setImmediate(r));
};

async function load() {
  vi.resetModules();
  return import('./local-folder');
}

describe('localFolderName and localFolderStatus', () => {
  afterEach(() => {
    delete g.window;
    clearPlatform();
  });

  it('are Readables a consumer can follow but not set', async () => {
    const m = await load();
    for (const r of [m.localFolderName, m.localFolderStatus]) {
      expect(Object.keys(r).sort()).toEqual(['get', 'subscribe']);
    }
    expect([m.localFolderName.get(), m.localFolderStatus.get()]).toEqual([null, 'unsupported']);
  });

  it('tell subscribers each change, in order, and stop at unsubscribe', async () => {
    installPlatform('idb');
    const undo = cloneHandles();
    try {
      g.window = { showDirectoryPicker: async () => fakeFolder('folder-a', 'disk-a', { 'player-a.csv': 'lat,lng\n1,2' }) };
      const m = await load();
      await settle();
      const heard: string[] = [];
      const offName = m.localFolderName.subscribe((v) => heard.push(`name ${v}`));
      const offStatus = m.localFolderStatus.subscribe((v) => heard.push(`status ${v}`));
      expect(await m.pickFolder()).toBe(true);
      await m.disconnectFolder();
      offName();
      expect(await m.pickFolder()).toBe(true);
      offStatus();
      await m.disconnectFolder();
      expect(heard).toEqual(['name folder-a', 'status connected', 'name null', 'status disconnected', 'status connected']);
      expect([m.localFolderName.get(), m.localFolderStatus.get()]).toEqual([null, 'disconnected']);
    } finally {
      undo();
    }
  });
});
