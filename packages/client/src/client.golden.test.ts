// Request equivalence with the recording: every call the client makes to the community Worker, on
// generated inputs, answered by canned responses (200 in each body kind, 204, 400, 401, 403 in
// each denial, 404, 409, 413, 429 with and without Retry-After, 500, 502, 503, malformed JSON and
// a network failure), sends the same requests and gives the same results and errors as recorded
// (golden.test-utils.ts says how). Per group: [cases, digest].
import { afterEach, describe, it } from 'vitest';
import { BackupApiError, BoardDeniedError, CommunityApiError, createApiClient, isValidSlug, seededVisibility, slugify } from './index';
import { goldenDigests, implFromClient, runGolden } from './golden.test-utils';
import { digestGoldens } from '../../../tooling/vitest/digests.test-utils';

const golden = digestGoldens(import.meta.url);

const pkg = { errors: { CommunityApiError, BoardDeniedError, BackupApiError }, slugify, isValidSlug, seededVisibility } as never;

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

describe('the client against the recording', () => {
  it('sends the same requests and gives the same results, group by group', async () => {
    const digests = await goldenDigests(async (baseUrl, rec, auth) =>
      implFromClient(createApiClient({ baseUrl, fetch: rec.fetch, getToken: () => auth.getToken(), refresh: (t) => auth.refresh(t) }), pkg),
    );
    golden.check(digests, 'GOLDEN');
  });

  it('does the same with no fetch passed in, through the global one at call time', async () => {
    const groups = await runGolden(async (baseUrl, rec, auth) => {
      const api = createApiClient({ baseUrl, getToken: () => auth.getToken(), refresh: (t) => auth.refresh(t) });
      globalThis.fetch = rec.fetch as typeof fetch;
      return implFromClient(api, pkg);
    });
    const { digest } = await import('./golden.test-utils');
    for (const group of ['community.listCsvs', 'leaderboards.publish', 'loadLiveFeed', 'backups.putBlob', 'withAuth', 'auth.refresh']) {
      const lines = groups.get(group)!;
      golden.check([lines.length, digest(lines.join('\n'))], 'GOLDEN', group);
    }
  });
});
