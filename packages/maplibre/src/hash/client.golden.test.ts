// createHashClient against its recording (../golden.test-utils.ts says how the digests were made).
// Every script gets a fresh copy of the client and every fake Worker a fresh copy of @tpg-kit/hash,
// as the recording evaluated each anew: the engine's work
// counters are per thread, and what a job cost is a difference of them. The Workers run what an
// app's entry runs: createHashHandler, given the Worker's image calls where it has them.
import { describe, it, vi } from 'vitest';
import { digest, runScript, type Side } from '../golden.test-utils';
import type * as Client from './client';
import { type HashApi, hashScripts } from './client.golden.test-utils';
import { digestGoldens } from '../../../../tooling/vitest/digests.test-utils';

const golden = digestGoldens(import.meta.url);

type HashModule = typeof import('@tpg-kit/hash');

function side(): Side<HashApi> {
  let client: typeof Client;
  let engines: HashModule[] = [];
  return {
    async prepare() {
      engines = [];
      for (let k = 0; k < 6; k++) {
        vi.resetModules();
        engines.push(await import('@tpg-kit/hash'));
      }
      vi.resetModules();
      client = await import('./client');
    },
    createClient: (host, spawn) => client.createHashClient(host, spawn),
    body: (scope, n) => {
      const handle = engines[n - 1].createHashHandler((msg, transfer) => scope.post(msg, transfer), scope.images);
      return (data) => handle(data as Parameters<typeof handle>[0]);
    },
  };
}

describe('createHashClient, against the recorded client', () => {
  it('runs every recorded script', () => {
    golden.keys(
      hashScripts.map((s) => s.name),
      'GOLDEN',
    );
  });

  for (const script of hashScripts) {
    it(`registers, asks, answers, drops and falls back as recorded: ${script.name}`, async () => {
      const { text, lines } = await runScript(side(), script);
      golden.check([lines, digest(text)], 'GOLDEN', script.name);
    });
  }
});
