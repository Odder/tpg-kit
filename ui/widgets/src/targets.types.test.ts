// The target widgets' exported types and functions, pinned at the type level (`pnpm typecheck`
// compiles it) against the shapes and signatures transcribed below. The round import's module
// functions take a trailing `api` (RoundApi, what they read of the services' api, which an ApiClient
// is).
import type { Round, SnapshotRound } from '@tpg-kit/board';
import type { ApiClient } from '@tpg-kit/client';
import type { Coordinate, TargetMode } from '@tpg-kit/geo';
import { describe, expectTypeOf, it } from 'vitest';
import {
  getCoordKey,
  newerFollowedRound,
  payloadForApiRound,
  payloadForBoardRound,
  resolveRoundPayload,
  type RoundApi,
  type RoundImportPayload,
  type RoundProvenance,
  type RoundRef,
  sigOfEntries,
  type TargetEntry,
  type TargetRecentState,
} from './index';

interface OldTargetEntry {
  id: string;
  input: string;
  coord: Coordinate | null;
  lineEndInput: string;
  lineEnd: Coordinate | null;
}
type OldRoundProvenance =
  | { kind: 'api'; gameId: number; gameName: string; season: number; round: number; live: boolean; follow?: boolean; sig: string }
  | { kind: 'board'; slug: string; title: string; index: number; roundName?: string; live: boolean; follow?: boolean; sig: string };
type OldRoundRef =
  | { kind: 'api'; gameId: number; gameName?: string; season?: number; round?: number; live?: boolean }
  | { kind: 'board'; slug: string; index?: number; live?: boolean };
interface OldRoundImportPayload {
  entries: { input: string; lineEndInput: string }[];
  mode: TargetMode;
  circleRadius?: number;
  provenance: Omit<OldRoundProvenance & { kind: 'api' }, 'sig'> | Omit<OldRoundProvenance & { kind: 'board' }, 'sig'>;
}
interface OldTargetRecentState {
  sig: string;
  targets: { input: string; lineEndInput: string }[];
  mode: TargetMode;
  circleRadius: number;
  provenance: OldRoundProvenance | null;
  ts: number;
}

describe('the pinned shapes and signatures (a type-level test)', () => {
  it('the types', () => {
    expectTypeOf<TargetEntry>().toEqualTypeOf<OldTargetEntry>();
    expectTypeOf<RoundProvenance>().toEqualTypeOf<OldRoundProvenance>();
    expectTypeOf<RoundRef>().toEqualTypeOf<OldRoundRef>();
    expectTypeOf<RoundImportPayload>().toEqualTypeOf<OldRoundImportPayload>();
    expectTypeOf<TargetRecentState>().toEqualTypeOf<OldTargetRecentState>();
  });

  it('the functions, with the trailing api', () => {
    expectTypeOf(payloadForApiRound).toEqualTypeOf<(gameId: number, gameName: string, round: Round) => RoundImportPayload>();
    expectTypeOf(payloadForBoardRound).toEqualTypeOf<(slug: string, round: SnapshotRound, api: RoundApi) => RoundImportPayload>();
    expectTypeOf(resolveRoundPayload).toEqualTypeOf<(ref: RoundRef, api: RoundApi) => Promise<RoundImportPayload | null>>();
    expectTypeOf(newerFollowedRound).toEqualTypeOf<(prov: RoundProvenance, currentSig: () => string, api: RoundApi) => Promise<RoundImportPayload | null>>();
    expectTypeOf(sigOfEntries).toEqualTypeOf<(entries: { coord: Coordinate | null; lineEnd?: Coordinate | null }[]) => string>();
    expectTypeOf(getCoordKey).toEqualTypeOf<(coord: { lat: number; lng: number }) => string>();
  });

  it('the services’ api is a RoundApi', () => {
    expectTypeOf<ApiClient>().toMatchTypeOf<RoundApi>();
  });
});
