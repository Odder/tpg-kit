// The community Discord servers, as the Worker knows them (D72): Cellery's own list
// (apps/cellery/src/servers.ts, through its `cellery/servers` entry, the one app-to-app import, which
// depcruise names), bound by @tpg-kit/base's createServerRegistry. The site and its Worker read one
// list, so they never disagree about which servers exist. Its importers (lib/guilds.ts,
// leaderboard/{scope, publish, live, live-config}.ts, routes/patch-meta.ts) import this module. The contract subject builds the
// Worker with `cellery/servers` swapped for the mock's servers (test/build.test-utils.ts).

import { createServerRegistry } from '@tpg-kit/base';
import { TPG_SERVERS } from 'cellery/servers';

export type { TpgServer } from '@tpg-kit/base';
export { TPG_SERVERS };

export const { serverById, resolveServer } = createServerRegistry(TPG_SERVERS);
