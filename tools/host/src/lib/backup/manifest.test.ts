import { describe, it, expect } from 'vitest';
import { MOCK_BACKUP, MOCK_UNREADABLE_BACKUP } from '@tpg-kit/client/mock';
import { buildManifest, manifestToContext } from './manifest';
import type { HostConfig, HostPlayer } from '@tpg-kit/scoring';

const REGISTRY: HostPlayer[] = [
  { id: 'p1', username: 'alice', nickname: 'Alice' },
  { id: 'p2', nickname: 'Bob' },
];

function sampleContext(): HostConfig {
  const geo = JSON.stringify({
    type: 'FeatureCollection',
    features: Array.from({ length: 80 }, (_, i) => ({
      type: 'Feature',
      properties: {},
      geometry: { type: 'Point', coordinates: [i, i] },
    })),
  });
  const generation = {
    area: 'custom',
    customGeoJson: geo,
    customGeoJsonName: 'zones',
  } as unknown as HostConfig['generation'];
  const scoring = {
    scorer: 'closest',
    dedupe: 'last',
    formula: { terms: [] },
  } as unknown as HostConfig['scoring'];
  return {
    id: 'ctx-42',
    name: 'Cloud season',
    generation,
    generators: [{ id: 'g1', name: 'Zones', settings: generation }],
    selectedGeneratorId: 'g1',
    message: { template: 'Go!', targetLine: '{coords}', coordPrecision: 5 },
    scoring,
    exportFormat: { header: 'Rank', row: '{rank}' },
    targets: [{ input: '1,2', lineEndInput: '' }],
    targetMode: 'point',
    circleRadius: 500,
    teams: [
      { id: 't1', memberIds: ['p1'] },
      { id: 't2', memberIds: ['p2'] },
    ],
    threadMessages: [],
    lockRoster: true,
    submissionNameKind: 'username',
    format: { mode: 'standard' },
    roundDefaults: { durationHours: 24 },
    rounds: [
      {
        id: 'r1',
        index: 1,
        status: 'locked',
        snapshot: {
          generation,
          targets: [{ input: '1,2', lineEndInput: '' }],
          targetMode: 'point',
          circleRadius: 500,
          scoring,
          threadMessages: [
            {
              id: 'm1',
              username: 'alice',
              timestamp: '',
              body: '1.0, 2.0',
              imageUrls: [],
              hasImageIndicator: false,
              fingerprint: 'f1',
              entries: [
                {
                  playerId: 'p1',
                  player: 'Alice',
                  coord: { lat: 1, lng: 2 },
                  sourceLine: '1.0, 2.0',
                  viaMention: false,
                },
              ],
              excluded: false,
              reviewed: false,
            },
          ],
          teams: [{ id: 't1', memberIds: ['p1'] }],
        },
        lockedAt: 1780000000000,
      },
    ] as HostConfig['rounds'],
    currentRoundId: 'r1',
    published: { slug: 'cloud-season', lastUpdated: 1780000001000 },
  };
}

describe('buildManifest / manifestToContext', () => {
  it('extracts geojson into blobs and keeps the yaml small', async () => {
    const ctx = sampleContext();
    const { manifest, blobs } = await buildManifest(ctx, REGISTRY, 'Test · Device', 123);

    expect(manifest.schemaVersion).toBe(1);
    expect(manifest.contextId).toBe('ctx-42');
    expect(manifest.updatedAt).toBe(123);
    expect(manifest.deviceLabel).toBe('Test · Device');
    // The duplicated geojson (generation + snapshot) is ONE blob.
    expect(blobs.size).toBe(1);
    expect(Object.keys(manifest.blobs)).toEqual([...blobs.keys()]);
    expect(manifest.yaml).not.toContain('FeatureCollection');
    expect(manifest.yaml).toContain('tpgblob:sha256:');
  });

  it('computes honest stats', async () => {
    const { manifest } = await buildManifest(sampleContext(), REGISTRY, 'd');
    expect(manifest.stats).toEqual({
      rounds: 1,
      lockedRounds: 1,
      submissions: 1, // snapshot message; live thread is empty
      players: 2, // p1 via teams/snapshot, p2 via teams
      teams: 2,
      hasPublished: true,
    });
  });

  it('restores the exact context, keeping id and published', async () => {
    const ctx = sampleContext();
    const { manifest, blobs } = await buildManifest(ctx, REGISTRY, 'd');
    const { ctx: restored, players } = manifestToContext(manifest, (h) => blobs.get(h)!);
    expect(restored).toEqual(ctx);
    expect(players.map((p) => p.id).sort()).toEqual(['p1', 'p2']);
  });

  it('contentHash is stable across rebuilds and changes when the context does', async () => {
    const a = await buildManifest(sampleContext(), REGISTRY, 'd1', 1);
    const b = await buildManifest(sampleContext(), REGISTRY, 'd2', 2);
    // Device label and timestamp differ; content does not.
    expect(b.manifest.contentHash).toBe(a.manifest.contentHash);

    const changed = sampleContext();
    changed.name = 'Renamed season';
    const c = await buildManifest(changed, REGISTRY, 'd1', 1);
    expect(c.manifest.contentHash).not.toBe(a.manifest.contentHash);
  });

  it('throws when a referenced blob is missing', async () => {
    const { manifest } = await buildManifest(sampleContext(), REGISTRY, 'd');
    expect(() =>
      manifestToContext(manifest, () => {
        throw new Error('blob missing');
      }),
    ).toThrow('blob missing');
  });
});

// The mock world's seeded backup: a real context file, so the dev site's restore gives a context,
// and the same context backs up to the same manifest. The planted one the restore cases refuse isn't.
describe("the mock's seeded backups", () => {
  it('Spring Cup restores, and backs up again byte for byte', async () => {
    const { ctx, players } = manifestToContext(MOCK_BACKUP.manifest, (hash) => {
      if (hash !== MOCK_BACKUP.blobHash) throw new Error(`no blob ${hash}`);
      return MOCK_BACKUP.blob;
    });
    expect(ctx).toMatchObject({ id: 'ctx-spring', name: 'Spring Cup', published: { slug: 'spring-cup' } });
    expect(ctx.generation.customGeoJson).toBe(MOCK_BACKUP.blob);
    expect(ctx.rounds?.map((r) => r.status)).toEqual(['locked', 'active']);
    expect(players.map((p) => p.username)).toEqual(['player-a', 'player-b', 'player-c', 'player-d']);
    const again = await buildManifest(ctx, players, MOCK_BACKUP.manifest.deviceLabel, MOCK_BACKUP.manifest.updatedAt);
    expect(again.manifest).toEqual(MOCK_BACKUP.manifest);
    expect([...again.blobs]).toEqual([[MOCK_BACKUP.blobHash, MOCK_BACKUP.blob]]);
  });

  it('the unreadable one is no context', () => {
    expect(() => manifestToContext(MOCK_UNREADABLE_BACKUP.manifest, () => MOCK_UNREADABLE_BACKUP.blob)).toThrow('Backup manifest contains no readable context');
  });
});
