// The flag components on Windows, where they draw Twemoji images from the platform's folder.
// FlagText reads navigator.platform when it loads, so the platform is set before any import.
//
// - With jsDelivr's folder as twemojiBaseUrl (what Cellery installs), every flag case records what
//   its Windows golden holds (__fixtures__/components-goldens-windows.json).
// - Without one (D44), every flag case records what its golden OFF Windows holds
//   (__fixtures__/components-goldens.json): the flags stay text.
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
  Object.defineProperty(navigator, 'platform', { configurable: true, value: 'Win32' });
});

import offWindowsFile from './__fixtures__/components-goldens.json';
import windowsFile from './__fixtures__/components-goldens-windows.json';
import { flagCases, PINNED_SITE_TWEMOJI } from './cases.test-utils';
import { firstDifference, fromGoldens, type Goldens, play, goldenRecorder, recording, RUNS } from './equiv.test-utils';
import { isWindows } from './FlagText';
import { installOldSite, kit, RECORDED_WITH } from './kit.test-utils';
import { setUiPlatform } from './platform';

const onWindows = windowsFile as unknown as Goldens;
const offWindows = offWindowsFile as unknown as Goldens;
const all = flagCases(kit);
const windows = goldenRecorder(import.meta.url, './__fixtures__/components-goldens-windows.json', {
  ids: all.map((c) => c.id),
  format: RUNS,
  recordedWith: RECORDED_WITH,
});

afterEach(() => setUiPlatform(null));

it.skipIf(recording())('runs as Windows', () => {
  expect(isWindows).toBe(true);
  expect(Object.keys(onWindows.cases)).toEqual(all.map((c) => c.id));
  expect(onWindows.frames.join('')).toContain(`src="${PINNED_SITE_TWEMOJI}/1f1f3-1f1f4.svg"`);
});

describe('with the jsDelivr twemojiBaseUrl: Twemoji images', () => {
  for (const c of all)
    it(c.id, async () => {
      installOldSite();
      const got = await play(c);
      if (windows.record(c.id, got)) return;
      expect(firstDifference(fromGoldens(onWindows, c.id)!, got)).toBeNull();
    });
});

describe.skipIf(recording())('the same folder with a trailing slash', () => {
  for (const c of all)
    it(c.id, async () => {
      setUiPlatform({ storage: localStorage, twemojiBaseUrl: `${PINNED_SITE_TWEMOJI}/` });
      expect(firstDifference(fromGoldens(onWindows, c.id)!, await play(c))).toBeNull();
    });
});

describe.skipIf(recording())('without a twemojiBaseUrl: the flags stay text, as off Windows', () => {
  for (const c of all)
    for (const platform of ['no platform', 'storage only'] as const)
      it(`${c.id} (${platform})`, async () => {
        setUiPlatform(platform === 'no platform' ? null : { storage: localStorage });
        const got = await play(c);
        expect(firstDifference(fromGoldens(offWindows, c.id)!, got)).toBeNull();
        expect(got.frames.map((f) => f.dom).join('')).not.toContain('<img');
      });
});
