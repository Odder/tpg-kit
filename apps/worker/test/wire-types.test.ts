// The Worker keeps its own wire types (src/types.ts: "keep them in sync"), and
// D72 checks them against the client's at compile time: `pnpm typecheck` (tsconfig.test.json) fails
// when the two drift. The assertions do nothing at run time.
// The client's two type files, by path: its entry brings DOM-typed code this program (workers-types) can't take.
import type * as ClientBackups from '../../../packages/client/src/backup-types';
import type * as Client from '../../../packages/client/src/types';
import { describe, expectTypeOf, it } from 'vitest';
import type * as Worker from '../src/types';

describe("the Worker's wire types", () => {
  it("are the client's", () => {
    expectTypeOf<Worker.DisplayNameSource>().toEqualTypeOf<Client.DisplayNameSource>();
    expectTypeOf<Worker.Visibility>().toEqualTypeOf<Client.Visibility>();
    expectTypeOf<Worker.CommunityCsvMeta>().toEqualTypeOf<Client.CommunityCsvMeta>();
    expectTypeOf<Worker.CommunityUploadPayload>().toEqualTypeOf<Client.CommunityUploadPayload>();
    expectTypeOf<Worker.CommunityMetaPatchPayload>().toEqualTypeOf<Client.CommunityMetaPatchPayload>();
    expectTypeOf<Worker.BackupStats>().toEqualTypeOf<ClientBackups.BackupStats>();
    expectTypeOf<Worker.BackupManifest>().toEqualTypeOf<ClientBackups.BackupManifest>();
    expectTypeOf<Worker.BackupListEntry>().toEqualTypeOf<ClientBackups.BackupListEntry>();
  });
});
