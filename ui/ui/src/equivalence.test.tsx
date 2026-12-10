// Each component against its golden (D44): every case in cases.test-utils.tsx, played with
// Cellery's platform installed, must record exactly what the golden holds
// (__fixtures__/components-goldens.json; tooling/vitest/README.md says how to re-record it): the same <body>
// after every step, Portals included, the same body style, the same callback calls and the same
// localStorage.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import goldenFile from './__fixtures__/components-goldens.json';
import { cases } from './cases.test-utils';
import { distinctFrames, firstDifference, fromGoldens, type Goldens, play, expectSource, goldenRecorder, recording, RUNS } from './equiv.test-utils';
import { installOldSite, kit, RECORDED_WITH } from './kit.test-utils';
import { setUiPlatform } from './platform';

const goldens = goldenFile as unknown as Goldens;
const all = cases(kit);
const recorder = goldenRecorder(import.meta.url, './__fixtures__/components-goldens.json', {
  ids: all.map((c) => c.id),
  format: RUNS,
  recordedWith: RECORDED_WITH,
});

beforeEach(installOldSite);
afterEach(() => setUiPlatform(null));

describe.skipIf(recording())('the goldens', () => {
  it('carry their source and the versions they were recorded with', () => {
    expectSource(goldens.source);
    expect(goldens.recordedWith).toEqual({
      'solid-js': '2.0.4',
      jsdom: '31.0.1',
      '@solidjs/vite-plugin': '3.0.1',
      vitest: '5.1.2',
      '@solidjs/web': '2.0.4',
    });
  });

  it('hold one recording per case, no more and no fewer', () => {
    const ids = all.map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(Object.keys(goldens.cases)).toEqual(ids);
  });

  it('cover every component', () => {
    const names = new Set(all.map((c) => c.id.split(/[ :]/)[0]));
    expect([...names].sort()).toEqual([
      'Badge',
      'Button',
      'Card',
      'CollapsibleSidebar',
      'CountryFlag',
      'ExportButtons',
      'FlagName',
      'FlagText',
      'ImagePreview',
      'Input',
      'MobileSearchOverlay',
      'Modal',
      'ScoreAsIcon',
      'SmartInput',
      'Switch',
      'Tabs',
      'ViewModeToggle',
      'VirtualList',
    ]);
  });
});

describe('each component renders and behaves as recorded', () => {
  for (const c of all)
    it(c.id, async () => {
      const got = await play(c);
      if (recorder.record(c.id, got)) return;
      const want = fromGoldens(goldens, c.id);
      expect(want, 'a golden for this case').toBeDefined();
      expect(firstDifference(want!, got)).toBeNull();
      // The same frames step for step: a script that changed the DOM in the recording changes it
      // here too.
      expect(distinctFrames(got)).toBe(distinctFrames(want!));
    });
});
