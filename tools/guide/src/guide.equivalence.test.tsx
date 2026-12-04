// The Guide against its golden (D44): every case in guide.cases.test-utils.tsx, played on the page,
// must record exactly what the golden holds (__fixtures__/guide-goldens.json): the same <body> after
// every step, the same calls logged. The page runs on a test site that ships every tool it links to
// (guide.site.test-utils.ts), so link() gives every link's path. guide.links.test.tsx has the site
// without them.
import { beforeAll, describe, expect, it } from 'vitest';
import { firstDifference, fromGoldens, type Goldens, play, expectSource, goldenRecorder, recording, RUNS } from '../../../tooling/vitest/equiv.test-utils';
import goldenFile from './__fixtures__/guide-goldens.json';
import { Guide } from './Guide';
import { cases } from './guide.cases.test-utils';
import { CSV, GUIDE, installTestSite, PROXIMITY } from './guide.site.test-utils';

const goldens = goldenFile as unknown as Goldens;
const all = cases({ Guide });
const recorder = goldenRecorder(import.meta.url, './__fixtures__/guide-goldens.json', { ids: all.map((c) => c.id), format: RUNS });

beforeAll(() => installTestSite([PROXIMITY, CSV, GUIDE]));

describe.skipIf(recording())('the goldens', () => {
  it('carry their source and the versions they were recorded with', () => {
    expectSource(goldens.source);
    expect(goldens.recordedWith).toEqual({
      'solid-js': '1.9.10',
      jsdom: '25.0.1',
      'vite-plugin-solid': '2.11.10',
      vitest: '4.0.16',
      'babel-preset-solid': '1.9.10',
      '@solidjs/router': '0.15.4',
    });
  });

  it('hold one recording per case, no more and no fewer', () => {
    expect(Object.keys(goldens.cases)).toEqual(all.map((c) => c.id));
  });

  it('show the one screenshot the page keeps, and none of the eleven it leaves out', () => {
    const shown = new Set(goldens.frames.flatMap((f) => [...f.matchAll(/src="\/images\/([^"]+)"/g)].map((m) => m[1])));
    expect([...shown]).toEqual(['layers.png']);
  });

  it("hold the page's 19 links: 18 into proximity, 1 into csv", () => {
    const hrefs = fromGoldens(goldens, all[0].id)!
      .frames[0].dom.match(/<a [^>]*href="[^"]+"/g)!
      .map((a) => a.match(/href="([^"]+)"/)![1]);
    expect(hrefs.length).toBe(19);
    expect(hrefs.filter((h) => h === '/csv/editor')).toHaveLength(1);
  });
});

describe('the page', () => {
  for (const c of all)
    it(c.id, async () => {
      const got = await play(c);
      if (recorder.record(c.id, got)) return;
      const want = fromGoldens(goldens, c.id);
      expect(want).toBeDefined();
      expect(firstDifference(want!, got)).toBeNull();
    });
});
