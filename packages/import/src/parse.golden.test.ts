// Equivalence with the recording (parse.golden.test-utils.ts says how the digests were taken):
// through a Worker, without one (making it throws, as `new Worker` does where there are none), and
// with a Worker that reports an error, createParseClient and createParseHandler give the same
// results, exchange the same messages (transfer lists included) and log the same lines.
import { describe, it } from 'vitest';
import { createParseClient } from './parse-client';
import { createParseHandler } from './parse-worker';
import { type MakeClient, PARSE_SEEDS, type WorkerSide, digest, parseCase } from './parse.golden.test-utils';
import { digestGoldens } from '../../../tooling/vitest/digests.test-utils';

const make: MakeClient = async (worker) => createParseClient(worker ?? undefined);
const side: WorkerSide = (request, post) => void createParseHandler(post)(request);

const golden = digestGoldens(import.meta.url);

describe('the parse client and handler match the recording', () => {
  for (const platform of ['worker', 'none', 'crash'] as const) {
    it(`${PARSE_SEEDS.length} cases, ${platform}`, async () => {
      const got: string[] = [];
      for (const seed of PARSE_SEEDS) got.push(digest(await parseCase(make, side, platform, seed)));
      golden.check(got, 'GOLDEN', platform);
    }, 60_000); // 12 cases, three past CHUNKY_ROWS: seconds under ci:local's parallel load
  }
});
