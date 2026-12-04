// The contract suite's third subject (D72): a real Worker on Miniflare, on the mock's world. Per
// scenario, a fresh instance (the Worker keeps tokens for 60 s, server lists for five minutes and
// the live round for 45 s in isolate memory, and the suite assumes none of that), its bucket seeded
// with the world (`mockR2Objects`), its requests of its own answered by the world's fakes
// (`control.outbound`: Discord as the cast's accounts, the upstreams, the bot), its clock the mock's.
// contract.test.ts runs it.
//
// The bindings are the local top level's plus what the world needs: the mock's Discord app, the
// site's origin, the cast's moderators, and test secrets, so every route can work.

import { MOCK_DISCORD_APP_ID, type MockControl, mockR2Objects } from '@tpg-kit/client/mock';
import { BOT, SITE, type Subject, workerSubject } from '@tpg-kit/client/contract';
import { CLOCK_HEADER } from './build.test-utils';
import { readWorkerConfig } from '../config.test-utils';
import { startWorker } from './miniflare.test-utils';

export const TEST_SECRETS = {
  DISCORD_CLIENT_SECRET: 'test-client-secret',
  LIVE_KEY_SECRET: 'test-live-key-secret',
};

/** The bindings the Worker gets on the mock's world. */
export function worldBindings(control: MockControl, extra: Record<string, string> = {}): Record<string, string> {
  const users = Object.values(control.state().users as Record<string, { id: string; admin: boolean }>);
  return {
    DISCORD_CLIENT_ID: MOCK_DISCORD_APP_ID,
    ALLOWED_ORIGINS: SITE,
    ADMIN_DISCORD_IDS: users
      .filter((u) => u.admin)
      .map((u) => u.id)
      .join(','),
    BOT_API: BOT,
    ...TEST_SECRETS,
    ...extra,
  };
}

/**
 * The Worker in `script` (build.test-utils.ts) as a contract subject. `script` gets the scenario's
 * world once it's arranged: a Worker that bundles its alias map takes the world's.
 */
export function miniflareSubject(name: string, script: (control: MockControl) => Promise<string>, routes?: Set<string>): Subject {
  const config = readWorkerConfig('local');
  return workerSubject(
    name,
    async (control) => {
      let state: Parameters<typeof mockR2Objects>[0] | undefined;
      control.edit((s) => {
        state = s;
      });
      const worker = await startWorker({
        script: await script(control),
        compatibilityDate: config.compatibility_date!,
        compatibilityFlags: config.compatibility_flags,
        bindings: worldBindings(control),
        objects: await mockR2Objects(state!, { liveKeySecret: TEST_SECRETS.LIVE_KEY_SECRET }),
        outbound: (request) => control.outbound(request),
      });
      return {
        fetch(request) {
          const headers = new Headers(request.headers);
          headers.set(CLOCK_HEADER, String(control.clock.now()));
          return worker.fetch(new Request(request, { headers }));
        },
        dispose: () => worker.dispose(),
      };
    },
    routes,
  );
}
