// The alias map's types, pinned at the type level (`pnpm typecheck` compiles this file): client's
// RedactedAlias and AliasMapPayload are @tpg-kit/tracker's, and both are exactly the wire format of
// the Worker's GET /aliases. A change to tracker's types fails here, so the Worker is checked with it.
import type * as Tracker from '@tpg-kit/tracker';
import { describe, expectTypeOf, it } from 'vitest';
import type { CommunityBackend } from './community';
import type { AliasMapPayload, RedactedAlias } from './index';

describe('the alias map types', () => {
  it("are @tpg-kit/tracker's", () => {
    expectTypeOf<RedactedAlias>().toEqualTypeOf<Tracker.RedactedAlias>();
    expectTypeOf<AliasMapPayload>().toEqualTypeOf<Tracker.AliasMapPayload>();
  });

  it('are the wire format GET /aliases sends', () => {
    expectTypeOf<RedactedAlias>().toEqualTypeOf<{ canonical_name: string; aliases: string[] }>();
    expectTypeOf<AliasMapPayload>().toEqualTypeOf<{
      version: string;
      players: { canonical_name: string; aliases: string[] }[];
    }>();
  });

  it('are what getAliases resolves to', () => {
    expectTypeOf<ReturnType<CommunityBackend['getAliases']>>().toEqualTypeOf<Promise<AliasMapPayload | null>>();
  });
});
