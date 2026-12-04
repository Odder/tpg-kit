// The Guide on a site with another name: its welcome line names the installed site. On Cellery
// (guide.equivalence.test.tsx) the line reads "Welcome to Cellery's TPG Tools".
import { beforeAll, describe, expect, it } from 'vitest';
import { play } from '../../../tooling/vitest/equiv.test-utils';
import { Guide } from './Guide';
import { cases } from './guide.cases.test-utils';
import { CSV, GUIDE, installTestSite, PROXIMITY } from './guide.site.test-utils';

const [c] = cases({ Guide });

beforeAll(() => installTestSite([PROXIMITY, CSV, GUIDE], 'Example TPG Tools'));

describe('the Guide on a site named Example TPG Tools', () => {
  it('welcomes you to that site', async () => {
    const run = await play({ ...c, steps: [] });
    expect(run.frames[0].dom).toContain('"Welcome to Example TPG Tools"');
    expect(run.frames[0].dom).not.toContain('Cellery');
  });
});
