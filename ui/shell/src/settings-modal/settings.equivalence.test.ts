// The Settings modal and the Storage tab against their goldens: every case of
// settings.cases.test-utils.ts, played over the shell's own stores, must record exactly what the
// goldens hold (__fixtures__/settings-goldens.json): every frame of the
// <body>, the body's style, the log (onClose, the local folder's calls, tpg_settings byte for byte after
// every control) and localStorage at the end.
//
// The components are loaded as a site loads them, fresh for every case: the site installed
// (installSite, with the recorded list's tool rules in its tools' manifests, so the Storage tab groups
// as recorded), then the modal. The session, the geocoder world and the local folder are the cases'
// fakes.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { firstDifference, fromGoldens, type Goldens, goldenRecorder, recording, RUNS } from '../../../../tooling/vitest/equiv.test-utils';
import goldens from '../__fixtures__/settings-goldens.json';
import { RECORDED_WITH } from '../equiv.test-utils';
import { TOOL_STORAGE_RULES } from '../tool-storage-rules.test-utils';
import type { SiteConfig } from '../types';
import { CLOCK, playSettings, type Side, settingsCases, WORKER } from './settings.cases.test-utils';

const recorded = goldens as unknown as Goldens;
const cases = settingsCases();
const recorder = goldenRecorder(import.meta.url, '../__fixtures__/settings-goldens.json', {
  ids: cases.map((c) => c.id),
  format: RUNS,
  recordedWith: RECORDED_WITH,
});

/** A Worker site whose tools carry the recorded list's other rules. */
const SITE: SiteConfig = {
  name: 'Test site',
  description: 'A site for the tests.',
  home: `/${TOOL_STORAGE_RULES[0]?.id}`,
  nav: [],
  tools: TOOL_STORAGE_RULES.map((t) => ({
    id: t.id,
    title: t.id,
    description: `What ${t.id} is for.`,
    status: 'stable',
    routes: [{ path: `/${t.id}`, component: () => Promise.resolve({ default: () => null }) }],
    storage: t.rules,
  })),
  backend: { kind: 'worker', url: WORKER, discordClientId: 'test-client-id' },
};

async function loadPort(): Promise<Side> {
  vi.resetModules();
  vi.doMock('../auth/community-auth', () => import('../stores-equiv/fake-auth.test-utils'));
  vi.doMock('@tpg-kit/geocoder', async (orig) => ({ ...(await orig<object>()), ...(await import('../stores-equiv/fake-geo.test-utils')) }));
  vi.doMock('@tpg-kit/browser/players', async (orig) => {
    const f = await import('./fake-local-folder.test-utils');
    const { isLocalId, localIdToName, listLocalPlayers, loadLocalPlayerPoints, clearLocalCache, LocalFolderError } = f;
    const { localFolderName, localFolderStatus, pickFolder, requestFolderPermission, disconnectFolder } = f;
    return {
      ...(await orig<object>()),
      ...{ isLocalId, localIdToName, listLocalPlayers, loadLocalPlayerPoints, clearLocalCache, LocalFolderError },
      ...{ localFolderName, localFolderStatus, pickFolder, requestFolderPermission, disconnectFolder },
    };
  });
  const solid = await import('solid-js');
  const { installSite } = await import('../site');
  installSite(SITE);
  const { SettingsModal } = await import('./SettingsModal');
  const { StorageTab } = await import('./StorageTab');
  const { initTracker } = await import('../tracker/tracker');
  const fake = await import('./fake-local-folder.test-utils');
  const { play } = await import('../../../../tooling/vitest/equiv.test-utils');
  return { solid, play, SettingsModal, StorageTab, initTracker, folder: fake.folder, local: fake.control };
}

beforeAll(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(CLOCK);
});
afterAll(() => vi.useRealTimers());

describe('the Settings modal and the Storage tab match the recording', () => {
  it.skipIf(recording())('has a golden for every case and a case for every golden', () => {
    expect(Object.keys(recorded.cases).sort()).toEqual(cases.map((c) => c.id).sort());
  });

  it.each(cases.map((c) => [c.id, c] as const))('%s', async (id, c) => {
    const got = await playSettings(c, loadPort);
    if (recorder.record(id, got)) return;
    const want = fromGoldens(recorded, id);
    expect(want, 'no golden').toBeDefined();
    expect(firstDifference(want as NonNullable<typeof want>, got)).toBeNull();
  });
});
