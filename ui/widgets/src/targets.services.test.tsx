// The target widgets' seams to the services (D45), which the equivalence goldens can't isolate
// (there every case reads one mock): TargetCard and the round source need a provider, CoordinateInput
// and useLocationCache don't, and the round import's module functions read only the `api` they're
// given, including the refs no card makes (a live ref with a pin: a share link's). And what no case
// reaches: the entry's exports and
// prefetchResultLocations' default limit.
import type { LeaderboardSnapshot, Round, SnapshotRound } from '@tpg-kit/board';
import type { LoadResult } from '@tpg-kit/client';
import { setGeocoderPlatform } from '@tpg-kit/geocoder';
import { render } from '@solidjs/web';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mounting } from './throws.test-utils';
import { DATA_URL, geodataFetch } from './geodata.test-utils';
import { CoordinateInput, createRoundSource, payloadForBoardRound, resolveRoundPayload, type RoundApi, TargetCard, useLocationCache } from './index';

afterEach(() => {
  document.body.innerHTML = '';
});

const mount = (view: () => unknown) => {
  const root = document.createElement('div');
  document.body.append(root);
  // biome-ignore lint/suspicious/noExplicitAny: a test view returns whatever JSX it builds.
  return render(view as any, root);
};
const NO_PROVIDER = /<ServicesProvider> provides them; .* has no provider above this read/;

describe('what needs the services', () => {
  it('TargetCard and the round source throw without a provider', () => {
    expect(mounting(() => <TargetCard value={() => ''} onInput={() => {}} isPickMode={false} onPickModeToggle={() => {}} />)).toThrow(NO_PROVIDER);
    expect(
      mounting(() => {
        createRoundSource({ provenance: () => null, onImport: () => {} });
        return null;
      }),
    ).toThrow(NO_PROVIDER);
  });

  it('CoordinateInput and useLocationCache render without one', () => {
    const dispose = mount(() => {
      const { cacheSize } = useLocationCache();
      return (
        <>
          <CoordinateInput value="48.8584, 2.2945" onInput={() => {}} />
          <span>{cacheSize()}</span>
        </>
      );
    });
    expect(document.body.querySelector('input')).not.toBeNull();
    expect(document.body.querySelector('span')?.textContent).toBe('0');
    dispose();
  });
});

describe('the entry and the location cache', () => {
  it('@tpg-kit/widgets exports the target widgets, the round import and the two hooks', async () => {
    const widgets = await import('./index');
    for (const name of [
      'TargetCard',
      'CoordinateInput',
      'ProvenanceBar',
      'createRoundSource',
      'payloadForApiRound',
      'payloadForBoardRound',
      'resolveRoundPayload',
      'newerFollowedRound',
      'useTargetRecents',
      'sigOfEntries',
      'useLocationCache',
      'getCoordKey',
    ])
      expect(typeof (widgets as Record<string, unknown>)[name], name).toBe('function');
  });

  it('prefetchResultLocations takes the first 20 results by default (three points each)', async () => {
    setGeocoderPlatform({ baseUrl: DATA_URL, fetch: geodataFetch() });
    let cache: ReturnType<typeof useLocationCache> | undefined;
    const dispose = mount(() => {
      cache = useLocationCache();
      return null;
    });
    const p = (i: number, k: number) => ({ lat: i, lng: k });
    cache!.prefetchResultLocations(Array.from({ length: 21 }, (_, i) => ({ pointA: p(i, 1), pointB: p(i, 2), midpoint: p(i, 3) })));
    await vi.waitFor(() => expect(cache!.cacheSize()).toBe(60), { timeout: 10_000 });
    expect(cache!.isCached(p(19, 3))).toBe(true);
    expect(cache!.isCached(p(20, 1))).toBe(false);
    dispose();
    setGeocoderPlatform(null);
  });
});

describe('the round import reads the api it is given', () => {
  const round = (index: number, lat: number, live?: boolean): SnapshotRound =>
    ({
      index,
      name: `Round ${index}`,
      targetMode: 'point',
      targets: [{ coord: { lat, lng: 10 } }],
      rows: [],
      ...(live ? { live } : {}),
    }) as unknown as SnapshotRound;
  const fakeApi = (rounds: SnapshotRound[], games: { id: number; name: string }[] = []) => {
    const snapshot = { rounds } as unknown as LeaderboardSnapshot;
    return {
      games: {
        fetchGames: vi.fn(async () => games as never),
        fetchRounds: vi.fn(
          async (): Promise<Round[]> => [
            { number: 1, game: 9, season: 1, target: { lat: 1, lng: 2 }, ongoing: false, country: null, startTs: null, endTs: null, water: false },
          ],
        ),
        cachedCommunityBoards: vi.fn(() => [{ slug: 'board-a', title: 'Board A', format: 'Standard', accent: 'x' }]),
      },
      leaderboards: { loadSnapshot: vi.fn(async (): Promise<LoadResult> => ({ status: 'ok', snapshot })) },
    } satisfies RoundApi;
  };

  it("a board's title comes from the api's cached directory, else its slug", () => {
    const api = fakeApi([]);
    expect(payloadForBoardRound('board-a', round(2, 30), api).provenance).toMatchObject({ kind: 'board', slug: 'board-a', title: 'Board A', index: 2 });
    expect(payloadForBoardRound('board-b', round(2, 30), api).provenance).toMatchObject({ title: 'board-b' });
    expect(api.games.cachedCommunityBoards).toHaveBeenCalledTimes(2);
  });

  it('a board ref loads the board through the api: the live round, else the newest; a pin wins', async () => {
    const api = fakeApi([round(3, 30), round(1, 10), round(2, 20, true)]);
    expect((await resolveRoundPayload({ kind: 'board', slug: 'board-a' }, api))?.provenance).toMatchObject({ index: 2, follow: true });
    expect((await resolveRoundPayload({ kind: 'board', slug: 'board-a', index: 1 }, api))?.provenance).toMatchObject({ index: 1, live: false, follow: false });
    expect(api.leaderboards.loadSnapshot).toHaveBeenCalledWith('board-a');
    const none = fakeApi([round(1, 10)]);
    none.leaderboards.loadSnapshot.mockResolvedValueOnce({ status: 'notFound' });
    expect(await resolveRoundPayload({ kind: 'board', slug: 'board-a' }, none)).toBeNull();
  });

  it('a live ref ignores its pin, a pinned one keeps it (and stops following)', async () => {
    const api = fakeApi([round(1, 10), round(2, 20, true)]);
    const rounds: Round[] = [1, 2].map((number) => ({
      number,
      game: 9,
      season: 1,
      target: { lat: number, lng: 2 },
      ongoing: number === 2,
      country: null,
      startTs: null,
      endTs: null,
      water: false,
    }));
    api.games.fetchRounds.mockResolvedValue(rounds);
    expect((await resolveRoundPayload({ kind: 'api', gameId: 9, gameName: 'game-9', round: 1, live: true }, api))?.provenance).toMatchObject({
      round: 2,
      follow: true,
    });
    expect((await resolveRoundPayload({ kind: 'api', gameId: 9, gameName: 'game-9', round: 1 }, api))?.provenance).toMatchObject({ round: 1, follow: false });
    expect((await resolveRoundPayload({ kind: 'board', slug: 'board-a', index: 1, live: true }, api))?.provenance).toMatchObject({ index: 2, follow: true });
  });

  it("a game ref without its name asks the api's games for it", async () => {
    const api = fakeApi([], [{ id: 9, name: 'game-9' }]);
    expect((await resolveRoundPayload({ kind: 'api', gameId: 9 }, api))?.provenance).toMatchObject({ gameName: 'game-9', round: 1 });
    expect(api.games.fetchRounds).toHaveBeenCalledWith(9);
    expect(api.games.fetchGames).toHaveBeenCalledTimes(1);
    api.games.fetchGames.mockRejectedValueOnce(new Error('offline'));
    expect((await resolveRoundPayload({ kind: 'api', gameId: 9 }, api))?.provenance).toMatchObject({ gameName: 'Game 9' });
  });
});
