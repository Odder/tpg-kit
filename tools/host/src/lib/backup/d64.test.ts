// D64: the scheduled backup includes this tab's own edits. The scheduler's cheap check compares the last
// upload with the context's revision as saved (committedRevisions), not with this tab's view of the
// context, whose revision doesn't move when the tab saves its own edit: compared with the view, a tick
// after one would send nothing, and only "Back up now" (or another tab's write, a command, a reload)
// would bring it up. Everything else about the backup is backup.golden.test.ts's, every case against its
// recording.
//
// Played over the golden cases' platform and site (the same mocks).
import { describe, expect, it, vi } from 'vitest';
import { connectSite, playOnSite, type SiteCase } from '../../site-cases.test-utils';
import { type BackupModules, backupCases, backupFixture, backupWorld } from './backup.cases.test-utils';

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

const shapes = (n: number) =>
  JSON.stringify({
    type: 'FeatureCollection',
    features: Array.from({ length: n }, (_, i) => ({
      type: 'Feature',
      properties: { name: `zone ${i}` },
      geometry: { type: 'Point', coordinates: [i, i / 2] },
    })),
  });

/** A step's lines: from its "-- label" line to the next step's. */
function stepOf(lines: string[], label: string): string[] {
  const at = lines.indexOf(`-- ${label}`);
  expect(at, `no step "${label}"`).toBeGreaterThanOrEqual(0);
  const next = lines.findIndex((l, i) => i > at && l.startsWith('-- '));
  return lines.slice(at + 1, next < 0 ? undefined : next);
}
/** The requests in a step's lines (the mock Worker's, as the platform writes them). */
const requests = (lines: string[]) => lines.filter((l) => /^ {2}(GET|PUT|POST|DELETE) /.test(l)).map((l) => l.trim());

/** A golden case's sequence, with the tick its recording leaves out: this tab renames, then the scheduled tick. */
const OWN_EDIT: SiteCase<BackupModules> = {
  name: "a tick after this tab's own rename",
  as: 'owner',
  async run(t) {
    const a = await t.tab('a');
    a.host.createContextFromConfig(backupFixture('ctx-b', 'Backed up', shapes(42)));
    a.host.switchContext('ctx-b');
    await t.step('a context with a custom shape, on screen');
    a.scheduler.startBackupScheduler();
    t.timers[0].run();
    await t.settleLocks();
    await t.step('the first tick');
    t.advance(15 * 60_000);
    t.timers[1].run();
    await t.settleLocks();
    await t.step('the next tick: nothing has changed');
    a.host.renameContext('ctx-b', 'Backed up, renamed');
    await t.step('renamed here');
    t.out('the view revision, the saved one', [a.host.contextRevisions(), await a.host.committedRevisions()]);
    t.control.advance(61_000);
    t.advance(15 * 60_000);
    t.timers[1].run();
    await t.settleLocks();
    await t.step('the tick after');
    t.out('status', [a.status.backupStatus(), a.status.lastBackupAt(), a.status.backupError()]);
    t.advance(60_000);
    await t.call('backupNow', () => a.scheduler.backupNow());
    await t.step('Back up now');
  },
};

/** A tick that fires while this tab's rename is still queued, before any step lets it save. */
const QUEUED_EDIT: SiteCase<BackupModules> = {
  name: "a tick while this tab's rename is still queued",
  as: 'owner',
  async run(t) {
    const a = await t.tab('a');
    a.host.createContextFromConfig(backupFixture('ctx-q', 'Backed up', shapes(42)));
    a.host.switchContext('ctx-q');
    await t.step('a context with a custom shape, on screen');
    a.scheduler.startBackupScheduler();
    t.timers[0].run();
    await t.settleLocks();
    await t.step('the first tick');
    t.control.advance(61_000);
    t.advance(15 * 60_000);
    // The change check's read, at once: the rename is queued, not saved yet.
    a.host.renameContext('ctx-q', 'Backed up, renamed');
    t.out('the saved revision, read as the rename is queued', await a.host.committedRevisions());
    a.host.renameContext('ctx-q', 'Backed up, renamed again');
    t.timers[1].run();
    await t.settleLocks();
    await t.step('the tick, the second rename queued as it fired');
  },
};

describe("the scheduled backup includes this tab's own edits (D64)", () => {
  it('saves what this tab has queued before it checks, so a tick right after an edit sends it', async () => {
    const lines = await playOnSite(QUEUED_EDIT, load, backupWorld());
    expect(lines).toContain('the saved revision, read as the rename is queued = [{"id":"ctx-q","epoch":2,"rev":2}]');
    const tick = stepOf(lines, 'the tick, the second rename queued as it fired');
    expect(requests(tick)).toEqual(['PUT /backups/me/contexts/ctx-q -> 200']);
    expect(tick.some((l) => l.startsWith('  backup ctx-q: latest ') && l.includes('"name":"Backed up, renamed again"'))).toBe(true);
  });

  it("sends this tab's own rename at the next tick, and Back up now then finds nothing new", async () => {
    const lines = await playOnSite(OWN_EDIT, load, backupWorld());
    // The tab's own save leaves its view's revision where it was; the saved one moved (what the tick reads now).
    const revs = lines.find((l) => l.startsWith('the view revision, the saved one = '));
    expect(revs).toBe('the view revision, the saved one = [[{"id":"ctx-b","epoch":2,"rev":1}],[{"id":"ctx-b","epoch":2,"rev":2}]]');
    expect(requests(stepOf(lines, 'the next tick: nothing has changed'))).toEqual([]);
    const tick = stepOf(lines, 'the tick after');
    // Its manifest only: the blob is there already.
    expect(requests(tick)).toEqual(['PUT /backups/me/contexts/ctx-b -> 200']);
    expect(tick.some((l) => l.startsWith('  backup ctx-b: latest ') && l.includes('"name":"Backed up, renamed"'))).toBe(true);
    expect(tick.some((l) => l.startsWith('  kv tpg_backup:last:') && l.includes('"rev":2}'))).toBe(true);
    expect(lines).toContain(`status = ["ok",${1_767_225_600_000 + 30 * 60_000},null]`);
    expect(lines).toContain('backupNow -> {"ok":true}');
    expect(requests(stepOf(lines, 'Back up now'))).toEqual([]);
  });

  it("still ends a skip after Back up now, another tab's write, a command and a reload", async () => {
    const ends = backupCases().find((c) => c.name.startsWith('what ends a skip'));
    if (!ends) throw new Error('no case');
    const lines = await playOnSite(ends, load, backupWorld());
    const put = 'PUT /backups/me/contexts/ctx-e -> 200';
    expect(requests(stepOf(lines, 'Back up now: the rename goes up'))).toEqual([put]);
    expect(requests(stepOf(lines, 'the tick after Back up now: nothing new, so nothing goes up'))).toEqual([]);
    expect(requests(stepOf(lines, "the tick after another tab's write: it goes up"))).toEqual([put]);
    expect(requests(stepOf(lines, 'the tick after a command: it goes up'))).toEqual([put]);
    expect(requests(stepOf(lines, "the reloaded page's first tick: it goes up"))).toEqual([put]);
  });
});
