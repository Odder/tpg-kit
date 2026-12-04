// The cloud backup's golden cases: manifest.ts and blobs.ts on synthetic contexts, and the scheduler
// and the restore with the host store on the mock's fake Worker. backup.golden.test.ts plays them and
// compares with their recording, __fixtures__/backup-goldens.json.
//
// What they pin: a context's manifest (every field, its YAML text and contentHash) and its blobs (each
// hash, size and the hash of what's stored), byte for byte; the YAML export, import and export round
// trip, and the manifest's own (manifestToContext then buildManifest again); a scheduled backup (the
// first tick, blobs first; a tick with nothing new; "Back up now" after a rename made in this tab, which
// sends that rename (its manifest, not its blob, which is there already), and a change inside the
// Worker's rate limit, which waits; "Back up now" with nothing new, and a tick after another tab changed
// the context and changed it back (the content check: the same content, so nothing goes up); what ends
// a skip of this tab's own edits (D64: the scheduler's cheap check reads the saved revision, as this
// tab's view doesn't move when the tab saves its own edit; d64.test.ts pins the tick after one): a tick
// after Back up now (nothing new), after another tab's write, after a command and after a reload (each
// goes up); a restore over the local copy, of a context
// that isn't here, and of a backup missing a blob or gone. After each step:
// the host database's records, the backup's own kv records, every request the mock saw, and what the
// fake Worker stores for the signed-in user. The platform: ../../site-cases.test-utils.ts.
//
// The fixtures are synthetic (D24): the mock's cast, ctx-x style ids, made-up shapes.

import { createHash } from 'node:crypto';
import type { HostConfig, HostPlayer } from '@tpg-kit/scoring';
import { contextFromYaml, contextPlayersFromYaml, contextToYaml } from '@tpg-kit/scoring';
import { MOCK_UNREADABLE_BACKUP, type MockControl, storeBackup } from '@tpg-kit/client/mock';
import type * as Manifest from './manifest';
import type * as Restore from './restore';
import type * as Scheduler from './scheduler';
import type * as Status from './status';
import type { HostStore } from '../../stores/store.cases.test-utils';
import { unstampManifest } from '../../engine-stamps.test-utils';
import { caseSite, type SiteCase } from '../../site-cases.test-utils';

/** A tab's modules. */
export interface BackupModules {
  host: HostStore;
  manifest: typeof Manifest;
  scheduler: typeof Scheduler;
  restore: typeof Restore;
  status: typeof Status;
}

// biome-ignore lint/suspicious/noExplicitAny: the fixtures are old-shaped data written out by hand
type Any = any;

const sha = (text: string) => createHash('sha256').update(text, 'utf8').digest('hex');

/** A FeatureCollection of `n` points, as text: over the blob threshold (4,096 bytes) from 41 points. */
function shapes(n: number, offset = 0): string {
  return JSON.stringify({
    type: 'FeatureCollection',
    features: Array.from({ length: n }, (_, i) => ({
      type: 'Feature',
      properties: { name: `zone ${i}` },
      geometry: { type: 'Point', coordinates: [i + offset, i / 2] },
    })),
  });
}

const PLAYERS: HostPlayer[] = [{ id: 'p-a', username: 'player-a', nickname: 'Player A' } as HostPlayer, { id: 'p-b', nickname: 'Player B' } as HostPlayer];

const msg = (id: string, playerId: string, player: string, lat: number, lng: number) => ({
  id,
  username: player,
  timestamp: '2026-07-01T18:00:00Z',
  body: `${lat}, ${lng}`,
  imageUrls: [],
  hasImageIndicator: false,
  fingerprint: `fp-${id}`,
  entries: [{ playerId, player, coord: { lat, lng }, sourceLine: `${lat}, ${lng}`, viaMention: false }],
  excluded: false,
  reviewed: false,
});

/** A context whose custom shape is in its generator, an exclusion and a locked round's copy (`geo`), and maybe a second shape. */
export function backupFixture(id: string, name: string, geo: string, extra?: string): HostConfig {
  const generation = {
    area: 'custom',
    customGeoJson: geo,
    customGeoJsonName: 'zones',
    exclusions: [{ id: 'z1', kind: 'geojson', enabled: true, geoJson: geo }],
  } as Any;
  const scoring = { scorer: 'closest', dedupe: 'last', formula: { terms: [] } } as Any;
  return {
    id,
    name,
    generation,
    generators: [
      { id: 'g1', name: 'Zones', settings: generation },
      ...(extra ? [{ id: 'g2', name: 'Other zones', settings: { ...generation, customGeoJson: extra } }] : []),
    ],
    selectedGeneratorId: 'g1',
    message: { template: 'Go!', targetLine: '{coords}', coordPrecision: 5 },
    scoring,
    exportFormat: { header: 'Rank', row: '{rank}' },
    targets: [{ input: '1, 2', lineEndInput: '' }],
    targetMode: 'point',
    circleRadius: 500,
    teams: [
      { id: 't1', memberIds: ['p-a'] },
      { id: 't2', memberIds: ['p-b'] },
    ],
    threadMessages: [msg('m2', 'p-b', 'Player B', 3, 4)],
    lockRoster: true,
    submissionNameKind: 'username',
    format: { mode: 'standard' },
    roundDefaults: { durationHours: 24 },
    season: 2,
    discordServer: 'SERVER-A',
    rounds: [
      {
        id: 'r1',
        index: 1,
        status: 'locked',
        lockedAt: 1_767_000_000_000,
        snapshot: {
          generation,
          targets: [{ id: 'tg1', input: '1, 2', lineEndInput: '' }],
          targetMode: 'point',
          circleRadius: 500,
          scoring,
          threadMessages: [msg('m1', 'p-a', 'Player A', 1, 2)],
          teams: [{ id: 't1', memberIds: ['p-a'] }],
        },
      },
      {
        id: 'r2',
        index: 2,
        status: 'active',
        snapshot: {
          generation,
          targets: [{ id: 'tg2', input: '5, 6', lineEndInput: '' }],
          targetMode: 'point',
          circleRadius: 500,
          scoring,
          threadMessages: [],
          teams: [],
        },
      },
    ],
    currentRoundId: 'r2',
    published: { slug: 'zones-cup', lastUpdated: 1_767_000_001_000 },
  } as Any as HostConfig;
}

/** What the fake Worker keeps for the signed-in user: each context's stored manifest (when it changed) and versions, and each blob. */
export function backupWorld(): (control: MockControl) => string[] {
  const shown = new Map<string, string>();
  return (control) => {
    const lines: string[] = [];
    control.edit((state) => {
      const mine = state.backups.get(caseSite().user?.discord_id ?? '');
      if (!mine) return;
      for (const [ctxId, stored] of mine.contexts) {
        const versions = [...stored.versions.keys()].join(', ');
        const key = `backup ${ctxId}`;
        const text = `latest ${typeof stored.latest === 'string' ? unstampManifest(stored.latest) : stored.latest}; versions [${versions}]; uploaded ${stored.uploadedAt}`;
        if (shown.get(key) !== text) lines.push(`${key}: ${text}`);
        shown.set(key, text);
      }
      for (const [hash, content] of mine.blobs) {
        const key = `blob ${hash}`;
        const text = `${content.length} chars, sha256 ${sha(content) === hash ? 'matches' : sha(content)}`;
        if (shown.get(key) !== text) lines.push(`${key}: ${text}`);
        shown.set(key, text);
      }
    });
    return lines;
  };
}

/** The status line's signals. */
const statusOf = (t: BackupModules) => [t.status.backupStatus(), t.status.lastBackupAt(), t.status.backupError()];

export function backupCases(): SiteCase<BackupModules>[] {
  return [
    {
      name: 'manifests and blobs, and the YAML round trip',
      as: 'owner',
      async run(t) {
        const a = await t.tab('a');
        const fixtures: [string, HostConfig][] = [
          ['one shape in four places', backupFixture('ctx-one', 'One shape', shapes(42))],
          ['two shapes', backupFixture('ctx-two', 'Two shapes', shapes(42), shapes(41, 100))],
          ['small strings only', backupFixture('ctx-small', 'Small', shapes(2))],
        ];
        for (const [label, ctx] of fixtures) {
          const { manifest, blobs } = await a.manifest.buildManifest(ctx, PLAYERS, 'Test · Device', 1_767_225_600_123);
          t.out(`${label}: manifest`, manifest);
          t.out(
            `${label}: blobs`,
            [...blobs].map(([hash, content]) => `${hash} ${content.length} chars, sha256 ${sha(content) === hash ? 'matches' : sha(content)}`),
          );
          const again = await a.manifest.buildManifest(ctx, PLAYERS, 'Another · Device', 1_767_225_699_999);
          t.out(`${label}: built again elsewhere, later: the same hash and YAML`, [
            again.manifest.contentHash === manifest.contentHash,
            again.manifest.yaml === manifest.yaml,
          ]);
          const back = a.manifest.manifestToContext(manifest, (h) => blobs.get(h) as string);
          t.out(`${label}: restored context (sha256 of its JSON; the same JSON as the context)`, [
            sha(JSON.stringify(back.ctx)),
            JSON.stringify(back.ctx) === JSON.stringify(ctx),
          ]);
          t.out(`${label}: restored players`, back.players);
          const rebuilt = await a.manifest.buildManifest(back.ctx, back.players, 'Test · Device', 1_767_225_600_123);
          t.out(`${label}: rebuilt from the restore: the same manifest`, JSON.stringify(rebuilt.manifest) === JSON.stringify(manifest));
          const yaml = contextToYaml(ctx, PLAYERS);
          const parsed = contextFromYaml(yaml);
          const yaml2 = parsed ? contextToYaml(parsed, contextPlayersFromYaml(yaml)) : null;
          t.out(`${label}: the YAML export (sha256, length), and export, import, export: the same text`, [sha(yaml), yaml.length, yaml2 === yaml]);
        }
        await t.call('a referenced blob missing', async () => {
          const { manifest } = await a.manifest.buildManifest(fixtures[0][1], PLAYERS, 'd', 1);
          return a.manifest.manifestToContext(manifest, () => {
            throw new Error('blob missing');
          });
        });
        await t.step('built');
      },
    },
    {
      name: 'a scheduled backup, then nothing to upload',
      as: 'owner',
      async run(t) {
        const a = await t.tab('a');
        a.host.createContextFromConfig(backupFixture('ctx-b', 'Backed up', shapes(42)));
        a.host.switchContext('ctx-b');
        await t.step('a context with a custom shape, on screen');
        t.out('status before', statusOf(a));
        a.scheduler.startBackupScheduler();
        a.scheduler.startBackupScheduler();
        t.out(
          'timers set',
          t.timers.map((x) => `${x.kind} ${x.ms}`),
        );
        t.timers[0].run();
        await t.settleLocks();
        await t.step('the first tick: every context goes up, blobs first');
        t.out('status', statusOf(a));
        t.advance(15 * 60_000);
        t.timers[1].run();
        await t.settleLocks();
        await t.step('the next tick: nothing has changed, so nothing goes up');
        a.host.renameContext('ctx-b', 'Backed up, renamed');
        await t.step('renamed here');
        t.control.advance(61_000);
        t.advance(15 * 60_000);
        t.advance(60_000);
        await t.call('backupNow (the rename)', () => a.scheduler.backupNow());
        await t.step('Back up now: the rename goes up, its manifest only, its blob is there already');
        a.host.renameContext('ctx-b', 'Renamed again');
        await t.step('renamed again');
        await t.call('backupNow (inside the rate limit)', () => a.scheduler.backupNow());
        t.out('status', statusOf(a));
        await t.step("a change inside the Worker's minute: it waits");
        t.control.advance(61_000);
        await t.call('backupNow (after it)', () => a.scheduler.backupNow('ctx-b'));
        t.out('status', statusOf(a));
        t.out('device label', a.scheduler.deviceLabel());
        await t.step('and goes up after it');
      },
    },
    {
      name: 'nothing new to upload: Back up now, and a tick after another tab changed it back',
      as: 'owner',
      async run(t) {
        const a = await t.tab('a');
        a.host.createContextFromConfig(backupFixture('ctx-u', 'Unchanged', shapes(42)));
        a.host.switchContext('ctx-u');
        await t.step('a context, on screen');
        await t.call('backupNow', () => a.scheduler.backupNow('ctx-u'));
        await t.step('backed up');
        t.control.advance(61_000);
        t.advance(61_000);
        await t.call('backupNow (nothing new)', () => a.scheduler.backupNow('ctx-u'));
        await t.step('Back up now with nothing new: the same content, so nothing goes up');
        const b = await t.tab('b');
        b.host.switchContext('ctx-u');
        b.host.setContextSeason(77);
        await t.step('b changes the season');
        b.host.setContextSeason(2);
        await t.step('and changes it back');
        t.out('revisions in a', a.host.contextRevisions());
        a.scheduler.startBackupScheduler();
        t.timers[0].run();
        await t.settleLocks();
        await t.step("a's tick: a newer revision, the same content, so nothing goes up and the revision is noted");
        t.out('status', statusOf(a));
      },
    },
    {
      name: "what ends a skip of this tab's own edits: Back up now, another tab's write, a command, a reload (D64)",
      as: 'owner',
      async run(t) {
        const a = await t.tab('a');
        a.host.createContextFromConfig(backupFixture('ctx-e', 'Ends the skip', shapes(42)));
        a.host.switchContext('ctx-e');
        await t.step('a context, on screen');
        a.scheduler.startBackupScheduler();
        t.timers[0].run();
        await t.settleLocks();
        await t.step('the first tick: it goes up');
        /** This tab's next scheduled tick: past the Worker's minute and the interval. */
        const tick = async (label: string) => {
          t.control.advance(61_000);
          t.advance(15 * 60_000);
          t.timers[1].run();
          await t.settleLocks();
          await t.step(label);
          t.out('status', statusOf(a));
        };
        a.host.renameContext('ctx-e', 'Renamed, then Back up now');
        await t.step('renamed here');
        t.control.advance(61_000);
        await t.call('backupNow', () => a.scheduler.backupNow());
        await t.step('Back up now: the rename goes up');
        await tick('the tick after Back up now: nothing new, so nothing goes up');
        const b = await t.tab('b');
        b.host.switchContext('ctx-e');
        b.host.setContextSeason(41);
        await t.step('another tab changes the season');
        await tick("the tick after another tab's write: it goes up");
        await t.call('startNextRound', () => a.host.startNextRound());
        await t.step('a command here: the next round');
        await tick('the tick after a command: it goes up');
        t.out('revisions in a', a.host.contextRevisions());
        a.host.renameContext('ctx-e', 'Renamed, then reloaded');
        await t.step('renamed here again');
        const c = await t.tab('c (the page reloaded)');
        c.host.switchContext('ctx-e');
        await t.step('the page reloaded (c)');
        const first = t.timers.length;
        c.scheduler.startBackupScheduler();
        t.control.advance(61_000);
        t.advance(15 * 60_000);
        t.timers[first].run();
        await t.settleLocks();
        await t.step("the reloaded page's first tick: it goes up");
        t.out('status in c', statusOf(c));
      },
    },
    {
      name: 'a restore',
      as: 'owner',
      async run(t) {
        const a = await t.tab('a');
        a.host.createContextFromConfig(backupFixture('ctx-r', 'To restore', shapes(42)));
        a.host.createContextFromConfig(backupFixture('ctx-g', 'Gone from here', shapes(42, 3)));
        a.host.switchContext('ctx-r');
        await t.step('two contexts');
        await t.call('backupNow (ctx-r)', () => a.scheduler.backupNow('ctx-r'));
        t.control.advance(61_000);
        await t.call('backupNow (ctx-g)', () => a.scheduler.backupNow('ctx-g'));
        a.host.renameContext('ctx-r', 'Changed here since');
        a.host.setContextSeason(9);
        a.host.deleteContext('ctx-g');
        await t.step('backed up, then one changed here and the other deleted');
        const restore = async (label: string, ctxId: string) => {
          const got = (await t.call('fetchRestoreCandidate (' + label + ')', async () => {
            const c = await a.restore.fetchRestoreCandidate(ctxId);
            return (
              c && {
                manifestName: c.manifest.name,
                contentHash: c.manifest.contentHash,
                name: c.ctx.name,
                season: c.ctx.season,
                ctxSha256: sha(JSON.stringify(c.ctx)),
                players: c.players.map((p) => p.id),
              }
            );
          })) as { ctx: HostConfig } | null | undefined;
          if (!got) return;
          const c = await a.restore.fetchRestoreCandidate(ctxId);
          await t.call('applyRestore (' + label + ')', async () => (c ? ((await a.restore.applyRestore(c))?.name ?? null) : 'none'));
        };
        await restore('over the local copy', 'ctx-r');
        await t.step('restored over the local copy');
        t.out('a sees', [a.host.working.name, a.host.working.season]);
        await restore('a context deleted here', 'ctx-g');
        await t.step('restored a context that was deleted here');
        t.out(
          'a contexts',
          a.host.contexts().map((c) => c.name),
        );
        // A backup made on another device, of a context with players this browser doesn't have.
        const other = await a.manifest.buildManifest(
          backupFixture('ctx-o', 'From another device', shapes(41, 7)),
          PLAYERS,
          'Firefox · Linux',
          1_767_225_000_000,
        );
        t.control.edit((state) => {
          const mine = state.backups.get(caseSite().user?.discord_id ?? '');
          const stored = JSON.stringify(other.manifest);
          mine?.contexts.set('ctx-o', { latest: stored, uploadedAt: 1_767_225_000_000, versions: new Map([[other.manifest.updatedAt, stored]]) });
          for (const [hash, content] of other.blobs) mine?.blobs.set(hash, content);
        });
        await restore('a context from another device, with its players', 'ctx-o');
        await t.step('restored a context made on another device, its players with it');
        t.out(
          'a players',
          a.host.players().map((p) => p.id),
        );
        // The mock world's own backup is a context: in its place, one that isn't.
        t.control.edit((state) => storeBackup(state, caseSite().user?.discord_id ?? '', MOCK_UNREADABLE_BACKUP));
        await restore('the seeded backup, which is not a context', 'ctx-spring');
        await t.step('the seeded backup');
        t.control.edit((state) => {
          const mine = state.backups.get(caseSite().user?.discord_id ?? '');
          if (mine)
            for (const hash of [...mine.blobs.keys()]) if (hash !== '6d18edfe75b3149104038dcbca4d0096bbcb923f0f9fa4b49f4815344e75bb90') mine.blobs.delete(hash);
        });
        await restore('its blob gone', 'ctx-r');
        await restore('no such backup', 'ctx-none');
        await t.step('a blob gone, and a backup that is not there');
      },
    },
  ];
}
