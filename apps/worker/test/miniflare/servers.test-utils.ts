// `cellery/servers` in the test build (build.test-utils.ts): the mock's servers (SERVER-A is `guild-a`,
// non-numeric ids, D18), which the contract scenarios assume, in the shape the site's list has.
import type { TpgServer } from '@tpg-kit/base';
import { MOCK_SERVERS } from '@tpg-kit/client/mock';

export const TPG_SERVERS: TpgServer[] = MOCK_SERVERS.map((s) => ({ ...s, aliases: [...s.aliases] }));
