// @vitest-environment node
// The stores against their goldens: every case in cases.test-utils.ts, played on a fresh copy of the
// stores, started as the site install starts them, must log exactly what the goldens hold
// (__fixtures__/stores-goldens.json): what each step returns, every fetch and
// console line, the stores' exports and their memos' re-runs, localStorage and IndexedDB.
//
// The stores are loaded as a Worker site loads them: the site's client and official API
// (auth/start.ts, with a dev server's /tpg-official passthrough), the importer over a parse Worker
// that can't be made here, made at once, then start-stores.ts's startStores. The session, the
// geocoder world and the local folder are the cases' fakes.
import { describe, expect, it, vi } from 'vitest';
import goldens from '../__fixtures__/stores-goldens.json';
import { goldenRecorder, recording, withoutMeta } from '../../../../tooling/vitest/goldens.test-utils';
import { hearFreshSolid } from '../../../../tooling/vitest/solid-diagnostics.test-utils';
import { OFFICIAL, playStores, SHEET, type Stores, type StoresCase, storesCases, WORKER } from './cases.test-utils';

const cases = storesCases();
const recorded = goldens as unknown as Record<string, string[]>;
const recorder = goldenRecorder(import.meta.url, '../__fixtures__/stores-goldens.json', { ids: cases.map((c) => c.name) });

async function loadPort(c: StoresCase): Promise<Stores> {
  vi.resetModules();
  vi.doMock('../auth/community-auth', () => import('./fake-auth.test-utils'));
  vi.doMock('@tpg-kit/geocoder', async (orig) => ({ ...(await orig<object>()), ...(await import('./fake-geo.test-utils')) }));
  vi.doMock('@tpg-kit/browser/players', async (orig) => {
    const fake = await import('./fake-local-folder.test-utils');
    const { isLocalId, localIdToName, listLocalPlayers, loadLocalPlayerPoints, clearLocalCache, LocalFolderError } = fake;
    return { ...(await orig<object>()), isLocalId, localIdToName, listLocalPlayers, loadLocalPlayerPoints, clearLocalCache, LocalFolderError };
  });
  await hearFreshSolid(); // this port's copy of Solid, under the check after each test
  const solid = await import('solid-js');
  const { startSiteAuth } = await import('../auth/start');
  startSiteAuth({ backend: { kind: 'worker', url: c.worker ?? WORKER, discordClientId: 'test-client-id', officialBase: OFFICIAL } });
  const { installTrackerImporter, trackerImporter } = await import('../tracker/importer');
  installTrackerImporter(() => new Worker(new URL('https://site.example.invalid/tracker-parse.worker.js'), { type: 'module' }));
  // Made now, not at the first import: its chunk's load takes real time, which would let the official
  // API's requests run ahead of the maps' (independent requests; nothing reads their order). Its
  // laziness is platform.test.ts's.
  await trackerImporter();
  const { startStores } = await import('../start-stores');
  startStores({ tracker: { defaultSheetUrl: SHEET } });
  return {
    solid,
    settings: await import('../settings/settings'),
    aliases: await import('../aliases/aliases'),
    tracker: await import('../tracker/tracker'),
    players: await import('../sources/players'),
    trackerSource: await import('../sources/tracker-source'),
    points: await import('../sources/points'),
    linkSync: await import('../sources/player-link-sync'),
    editorPoints: await import('../sources/dataset-sources'),
    datasets: await import('@tpg-kit/browser/datasets'),
    auth: (await import('./fake-auth.test-utils')).control,
    geo: (await import('./fake-geo.test-utils')).control,
    local: (await import('./fake-local-folder.test-utils')).control,
  };
}

describe('the stores match the recording', () => {
  it.skipIf(recording())('has a golden for every case and a case for every golden', () => {
    expect(Object.keys(withoutMeta(recorded)).sort()).toEqual(cases.map((c) => c.name).sort());
  });

  it.each(cases.map((c) => [c.name, c] as const))('%s', async (_name, c) => {
    const got = await playStores(c, loadPort);
    if (recorder.record(c.name, got)) return;
    if (process.env.STORES_TRACE_DIR && JSON.stringify(got) !== JSON.stringify(recorded[c.name])) {
      const { writeFileSync } = await import('node:fs');
      writeFileSync(`${process.env.STORES_TRACE_DIR}/${c.name.replace(/[^a-z0-9]+/gi, '-')}.json`, `${JSON.stringify(got, null, 1)}\n`);
    }
    expect(got).toEqual(recorded[c.name]);
  });
});
