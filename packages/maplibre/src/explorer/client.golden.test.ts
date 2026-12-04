// createSubmissionTileClient against its recording (../golden.test-utils.ts says how the digests
// were made). Its Workers run what an app's entry runs: @tpg-kit/explorer's createTileHandler.
import { createTileHandler, type TileRequest } from '@tpg-kit/explorer';
import { describe, it } from 'vitest';
import { digest, runScript, type Side } from '../golden.test-utils';
import { createSubmissionTileClient } from './client';
import { type SubmissionApi, submissionScripts } from './client.golden.test-utils';
import { digestGoldens } from '../../../../tooling/vitest/digests.test-utils';

const golden = digestGoldens(import.meta.url);

const side: Side<SubmissionApi> = {
  createClient: (host, spawn) => createSubmissionTileClient(host, spawn),
  body: (scope) => {
    const handle = createTileHandler((msg, transfer) => scope.post(msg, transfer));
    return (data) => handle(data as TileRequest);
  },
};

describe('createSubmissionTileClient, against the recorded client', () => {
  it('runs every recorded script', () => {
    golden.keys(
      submissionScripts.map((s) => s.name),
      'GOLDEN',
    );
  });

  for (const script of submissionScripts) {
    it(`registers, asks, answers and falls back as recorded: ${script.name}`, async () => {
      const { text, lines } = await runScript(side, script);
      golden.check([lines, digest(text)], 'GOLDEN', script.name);
    });
  }
});
