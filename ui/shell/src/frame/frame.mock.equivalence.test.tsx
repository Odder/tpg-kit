// The frame against its goldens on the mock backend (D40, D47): every mock case in
// frame.cases.test-utils.tsx, played on the test site on the mock (installed here once; the mock
// loads on demand, as on a mock site), against the mock cases' recordings
// (__fixtures__/frame-goldens.json): the mock login form (a picker of the mock's cast plus "a new
// account", D47; mock-login.test.tsx pins it) and the drawer's way to it among them.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import goldenFile from '../__fixtures__/frame-goldens.json';
import { distinctFrames, firstDifference, fromGoldens, type Goldens, goldenRecorder, RECORDED_WITH, RUNS } from '../equiv.test-utils';
import { installSite } from '../site';
import { CLOCK, cases, playFrame } from './frame.cases.test-utils';
import { kit } from './frame.kit.test-utils';
import { frameSite } from './frame.site.test-utils';

vi.mock('./settings-modal', async () => ({ SettingsModal: (await import('./frame.stubs.test-utils')).SettingsModalStub }));

const goldens = goldenFile as unknown as Goldens;
const mock = cases(kit).filter((c) => c.group === 'mock');
/** Records the mock cases; the Worker ones are frame.equivalence.test.tsx's. */
const recorder = goldenRecorder(import.meta.url, '../__fixtures__/frame-goldens.json', {
  ids: mock.map((c) => c.id),
  shared: cases(kit).map((c) => c.id),
  format: RUNS,
  recordedWith: [...RECORDED_WITH, '@solidjs/router'],
});

installSite(frameSite('mock'));

beforeAll(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(CLOCK);
});
afterAll(() => {
  vi.useRealTimers();
});

describe('each component renders and behaves as recorded (on the mock)', () => {
  for (const c of mock)
    it(c.id, async () => {
      const got = await playFrame(kit, c);
      if (recorder.record(c.id, got)) return;
      const want = fromGoldens(goldens, c.id);
      expect(want, 'a golden for this case').toBeDefined();
      expect(firstDifference(want!, got)).toBeNull();
      expect(distinctFrames(got)).toBe(distinctFrames(want!));
    });
});
