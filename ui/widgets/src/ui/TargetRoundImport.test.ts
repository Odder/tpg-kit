import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Round } from '@tpg-kit/board';
import type { LoadResult } from '@tpg-kit/client';
import type { RoundProvenance } from '../types';
import type { RoundApi } from './TargetRoundImport';

const rounds: Round[] = [];
// The services' api, faked: the module functions take it as their last argument. (isInServer is
// createRoundSource's, which none of these tests runs.)
const fetchRounds = vi.fn(async () => rounds);
const api: RoundApi = {
  games: { fetchGames: vi.fn(async () => []), fetchRounds, cachedCommunityBoards: () => [] },
  leaderboards: { loadSnapshot: vi.fn(async (): Promise<LoadResult> => ({ status: 'notFound' })) },
};

const { newerFollowedRound, payloadForApiRound } = await import('./TargetRoundImport');
const { sigOfEntries } = await import('../hooks/useTargetRecents');
const { parseCoordinate } = await import('@tpg-kit/geo');

const round = (number: number, lat: number, ongoing = false): Round => ({
  number,
  game: 7,
  season: 3,
  target: { lat, lng: 10 },
  ongoing,
  country: null,
  startTs: null,
  endTs: null,
  water: false,
});

/** The provenance a page saved when it imported `r` (and the targets' signature). */
function saved(r: Round, extra: Partial<RoundProvenance> = {}): RoundProvenance {
  const p = payloadForApiRound(7, 'Test TPG', r);
  const sig = sigOfEntries(p.entries.map((e) => ({ coord: parseCoordinate(e.input), lineEnd: null })));
  return { ...p.provenance, sig, ...extra } as RoundProvenance;
}

describe('newerFollowedRound', () => {
  beforeEach(() => {
    rounds.length = 0;
    vi.mocked(fetchRounds).mockClear();
  });

  it('moves a followed round on to the newest live one', async () => {
    const last = round(41, 40, true);
    const prov = saved(last);
    rounds.push({ ...last, ongoing: false }, round(42, 50, true));
    const next = await newerFollowedRound(prov, () => prov.sig, api);
    expect(next?.provenance).toMatchObject({ kind: 'api', round: 42, live: true, follow: true });
    expect(next?.entries[0].input).toBe('50.000000, 10.000000');
  });

  it('takes the latest round when none is live', async () => {
    const prov = saved(round(41, 40, true));
    rounds.push(round(41, 40), round(42, 50));
    const next = await newerFollowedRound(prov, () => prov.sig, api);
    expect(next?.provenance).toMatchObject({ round: 42, live: false, follow: true });
  });

  it('stays put on the same round', async () => {
    const r = round(42, 50, true);
    const prov = saved(r);
    rounds.push(round(41, 40), r);
    expect(await newerFollowedRound(prov, () => prov.sig, api)).toBeNull();
  });

  it('leaves a round the user stepped to alone', async () => {
    const prov = saved(round(40, 30), { live: false, follow: false });
    rounds.push(round(40, 30), round(42, 50, true));
    expect(await newerFollowedRound(prov, () => prov.sig, api)).toBeNull();
    expect(fetchRounds).not.toHaveBeenCalled();
  });

  it('reads an older save without `follow` by `live`', async () => {
    const prov = saved(round(41, 40, true));
    delete (prov as { follow?: boolean }).follow;
    rounds.push(round(41, 40), round(42, 50, true));
    expect((await newerFollowedRound(prov, () => prov.sig, api))?.provenance).toMatchObject({ round: 42 });

    const pinned = saved(round(41, 40));
    delete (pinned as { follow?: boolean }).follow;
    expect(await newerFollowedRound(pinned, () => pinned.sig, api)).toBeNull();
  });

  it('never overwrites targets edited after the import', async () => {
    const prov = saved(round(41, 40, true));
    rounds.push(round(41, 40), round(42, 50, true));
    expect(await newerFollowedRound(prov, () => 'edited', api)).toBeNull();
    expect(fetchRounds).not.toHaveBeenCalled();

    // …nor ones edited while the round was loading.
    let sig = prov.sig;
    const pending = newerFollowedRound(prov, () => sig, api);
    sig = 'edited';
    expect(await pending).toBeNull();
  });

  it('keeps the targets when the game is unreachable', async () => {
    const prov = saved(round(41, 40, true));
    expect(await newerFollowedRound(prov, () => prov.sig, api)).toBeNull();
  });
});
