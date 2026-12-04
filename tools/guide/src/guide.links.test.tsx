// The Guide on a site that doesn't ship proximity or csv (D45's amendment): link() is null for each of
// its 19 links, and each shows its label as text, linking nowhere. Everything else is as on the full
// site (guide.equivalence.test.tsx): the same text in the same order, the contents, the scrolling.
import { beforeAll, describe, expect, it } from 'vitest';
import { fromGoldens, type Goldens, play } from '../../../tooling/vitest/equiv.test-utils';
import { recording } from '../../../tooling/vitest/goldens.test-utils';
import goldenFile from './__fixtures__/guide-goldens.json';
import { Guide } from './Guide';
import { cases } from './guide.cases.test-utils';
import { GUIDE, installTestSite } from './guide.site.test-utils';

const goldens = goldenFile as unknown as Goldens;
const [c] = cases({ Guide });
const texts = (dom: string) =>
  dom
    .split('\n')
    .filter((l) => /^\s*"/.test(l))
    .map((l) => l.trim());

beforeAll(() => installTestSite([GUIDE]));

describe('the Guide without the tools it links to', () => {
  it.skipIf(recording())('keeps every label as text, in the same place, and links nowhere', async () => {
    const run = await play({ ...c, steps: [] });
    const full = fromGoldens(goldens, c.id)!.frames[0].dom;
    expect(full).toMatch(/<a /);
    expect(run.frames[0].dom).not.toMatch(/<a[ >]/);
    expect(texts(run.frames[0].dom)).toEqual(texts(full));
  });

  it('still has its contents and title', async () => {
    const run = await play({ ...c, steps: c.steps!.filter((s) => !s.name.startsWith('follow')).slice(0, 5) });
    expect(run.log).toContain('scrollIntoView #midpoint {"behavior":"smooth","block":"start"}');
    expect(run.log.some((l) => l.endsWith("title Guide · Cellery's TPG Tools"))).toBe(true);
  });
});
