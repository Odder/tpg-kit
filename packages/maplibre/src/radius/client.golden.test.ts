// createRadiusClient against its recording (../golden.test-utils.ts says how the digests were
// made). Its Workers run what an app's entry runs: @tpg-kit/geo's createRadiusHandler, given the
// Worker's image calls where it has them.
import { createRadiusHandler, type RadiusRequest } from '@tpg-kit/geo';
import { describe, it } from 'vitest';
import { digest, runScript, type Side } from '../golden.test-utils';
import { createRadiusClient, radiusFieldUrl, radiusTileUrl } from './client';
import { type RadiusApi, radiusScripts } from './client.golden.test-utils';
import { digestGoldens } from '../../../../tooling/vitest/digests.test-utils';

const golden = digestGoldens(import.meta.url);

const side: Side<RadiusApi> = {
  createClient: (host, spawn) => ({ ...createRadiusClient(host, spawn), radiusTileUrl, radiusFieldUrl }),
  body: (scope) => {
    const handle = createRadiusHandler((msg, transfer) => scope.post(msg, transfer), scope.images);
    return (data) => handle(data as RadiusRequest);
  },
};

describe('createRadiusClient, against the recorded client', () => {
  it('runs every recorded script', () => {
    golden.keys(
      radiusScripts.map((s) => s.name),
      'GOLDEN',
    );
  });

  for (const script of radiusScripts) {
    it(`registers, asks, answers and falls back as recorded: ${script.name}`, async () => {
      const { text, lines } = await runScript(side, script);
      golden.check([lines, digest(text)], 'GOLDEN', script.name);
    });
  }
});
