// A cloud restore keeps a locked round's engine stamp (D50). Not a golden case: the goldens' rounds
// name no engine. A context with round 1 locked and stamped is backed up as a manifest, as the
// scheduler builds it, put in the mock's cloud, then restored over a local copy and as a context deleted here;
// each time the record the restore saves names the engine round 1 names. Over the golden cases' platform and
// site (the same mocks as d64.test.ts).
import { SCORING_ENGINE } from '@tpg-kit/scoring';
import { describe, expect, it, vi } from 'vitest';
import { caseSite, connectSite, playOnSite, type SiteCase } from '../../site-cases.test-utils';
import { type BackupModules, backupFixture } from './backup.cases.test-utils';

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

const shapes = JSON.stringify({ type: 'FeatureCollection', features: [] });

const RESTORE: SiteCase<BackupModules> = {
  name: 'a cloud restore of a context whose round 1 names its engine',
  as: 'owner',
  async run(t) {
    const a = await t.tab('a');
    const ctx = backupFixture('ctx-s', 'Stamped', shapes);
    ctx.rounds![0].scoredBy = { ...SCORING_ENGINE };
    const { manifest, blobs } = await a.manifest.buildManifest(ctx, [], 'Firefox · Linux', 1_767_225_000_000);
    t.control.edit((state) => {
      const mine = state.backups.get(caseSite().user?.discord_id ?? '');
      const stored = JSON.stringify(manifest);
      mine?.contexts.set('ctx-s', { latest: stored, uploadedAt: 1_767_225_000_000, versions: new Map([[manifest.updatedAt, stored]]) });
      for (const [hash, content] of blobs) mine?.blobs.set(hash, content);
    });
    const restore = async (label: string) => {
      const c = await a.restore.fetchRestoreCandidate('ctx-s');
      await t.call(`applyRestore (${label})`, async () => (c ? ((await a.restore.applyRestore(c))?.name ?? null) : 'none'));
      await t.step(label);
      t.out(`round 1 names (${label})`, (await a.host.committedContext('ctx-s'))?.config.rounds?.[0].scoredBy ?? null);
    };
    await restore('as a context new here');
    a.host.renameContext('ctx-s', 'Stamped, renamed here');
    await t.step('renamed here');
    await restore('over the local copy');
  },
};

describe('a cloud restore keeps the engine a locked round names (D50)', () => {
  it('as a new context and over the local copy', async () => {
    const lines = await playOnSite(RESTORE, load, () => []);
    const named = JSON.stringify(SCORING_ENGINE);
    expect(lines).toContain(`round 1 names (as a context new here) = ${named}`);
    expect(lines).toContain(`round 1 names (over the local copy) = ${named}`);
  });
});
