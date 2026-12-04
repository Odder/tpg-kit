// The cloud backup against its recording. Every case in backup.cases.test-utils.ts must give exactly
// the recorded lines (__fixtures__/backup-goldens.json): the manifests and blobs byte for byte, the
// YAML round trips, and after each step the host database's records, the backup's kv records, the
// requests and what the fake Worker stores.
//
// The site is the case's (site-cases.test-utils.ts): the shell's api, auth and flags read it here. The
// land check is the store cases' ("north of the equator is land").
import { describe, expect, it, vi } from 'vitest';
import { goldenRecorder, recording, withoutMeta } from '../../../../../tooling/vitest/goldens.test-utils';
import goldens from './__fixtures__/backup-goldens.json';
import { connectSite } from '../../site-cases.test-utils';
import { playOnSite } from '../../site-cases.test-utils';
import { type BackupModules, backupCases, backupWorld } from './backup.cases.test-utils';
import { stamps } from '../../engine-stamps.test-utils';
import { SCORING_ENGINE } from '@tpg-kit/scoring';

vi.mock('@tpg-kit/shell/api', async (importOriginal) => {
  const { caseSite } = await import('../../site-cases.test-utils');
  return { ...(await importOriginal<object>()), siteApi: () => caseSite().api, siteServers: () => caseSite().servers, siteOrigin: () => null };
});
vi.mock('@tpg-kit/shell/auth', async (importOriginal) => {
  const { caseSite } = await import('../../site-cases.test-utils');
  return { ...(await importOriginal<object>()), isAuthenticated: () => !!caseSite().user, currentUser: () => caseSite().user };
});
vi.mock('@tpg-kit/shell/flags', async (importOriginal) => {
  const { caseSite } = await import('../../site-cases.test-utils');
  return { ...(await importOriginal<object>()), flagEnabled: (name: string) => caseSite().flags[name] ?? false };
});
vi.mock('@tpg-kit/shell/settings', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  isPointOnLand: (lat: number, _lng: number) => lat >= 0,
}));

const cases = backupCases();
const recorded = goldens as unknown as Record<string, string[]>;
const recorder = goldenRecorder(import.meta.url, './__fixtures__/backup-goldens.json', { ids: cases.map((c) => c.name) });

async function load(): Promise<BackupModules> {
  vi.resetModules();
  connectSite(await import('@tpg-kit/client'));
  return {
    host: await import('../../stores/host'),
    manifest: await import('./manifest'),
    scheduler: await import('./scheduler'),
    restore: await import('./restore'),
    status: await import('./status'),
  };
}

describe('the cloud backup matches its recording', () => {
  it.skipIf(recording())('has a golden for every case and a case for every golden', () => {
    expect(Object.keys(withoutMeta(recorded)).sort()).toEqual(cases.map((c) => c.name).sort());
    expect(cases.length).toBe(5);
  });

  it.each(cases.map((c) => [c.name, c] as const))('%s', async (_name, c) => {
    const got = await playOnSite(c, load, backupWorld());
    if (!recorder.record(c.name, got)) expect(got).toEqual(recorded[c.name]);
  });
});

describe.skipIf(recording())('the engine a locked round names (D50), which the golden leaves out', () => {
  it("a round the host locks names this engine where it is stored and in the YAML a backup keeps (whose hash, wherever it shows, is the YAML's without it)", () => {
    // engine-stamps.test-utils.ts takes each off what the cases write and keeps it here: the golden doesn't follow the engine's version.
    expect([...new Set(stamps.map((s) => s.in))].sort()).toEqual(['manifest', 'record']);
    // Each on a locked round. The locked rounds that name none were locked before rounds named one
    // (D50): the fixtures' (backupFixture's r1) and the mock's seeded backup's.
    const missing = stamps.filter((s) => s.engine === undefined);
    expect([...new Set(missing.map((s) => s.round))].sort()).toEqual(['00000000-0000-4000-8000-000000000018', 'r1']);
    for (const s of stamps) {
      expect(s.locked, `${s.in} ${s.round}`).toBe(true);
      if (s.engine !== undefined) expect(s.engine, `${s.in} ${s.round}`).toEqual(SCORING_ENGINE);
    }
    expect(stamps.filter((s) => s.engine !== undefined).length).toBeGreaterThan(0);
  });
});
