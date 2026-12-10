// The frame against its goldens on the mock backend (D40, D47): every mock case in
// frame.cases.test-utils.tsx, played on the test site on the mock (installed here once), against the
// mock cases' recordings (__fixtures__/frame-goldens.json): the mock login form and the drawer's way
// to it among them.
//
// The recordings hold the form as it opens before the mock has loaded: "Loading the mock…" over the
// "new account" fields. (The cast, once it has loaded, is mock-login.test.tsx's.) The mock is a chunk
// of its own that the shell loads on demand, so here its load is held for good: the cases play in
// the state they record, however fast the chunk would have come. Left to load, the cases only passed
// while they won a race: a first load takes longer than six cases, but a second run in one vitest
// (watch mode, a runner that keeps vitest warm) has the chunk ready, the cast was on screen by the
// first click, and four of the six failed.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import goldenFile from '../__fixtures__/frame-goldens.json';
import { distinctFrames, firstDifference, fromGoldens, type Goldens, goldenRecorder, RECORDED_WITH, RUNS, recording } from '../equiv.test-utils';
import { installSite } from '../site';
import { CLOCK, cases, playFrame } from './frame.cases.test-utils';
import { kit } from './frame.kit.test-utils';
import { frameSite } from './frame.site.test-utils';

vi.mock('./settings-modal', async () => ({ SettingsModal: (await import('./frame.stubs.test-utils')).SettingsModalStub }));
// The mock's chunk never arrives (above). Nothing here imports it but the shell's own import().
vi.mock('@tpg-kit/client/mock', () => new Promise(() => {}));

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

describe.skipIf(recording())('the mock cases’ recordings', () => {
  it('hold the mock login before the mock has loaded, in the four cases that open it, and never its cast', () => {
    const opened = mock.filter((c) => fromGoldens(goldens, c.id)?.frames.some((f) => f.dom.includes('"Mock login (dev only).')));
    expect(opened.map((c) => c.id)).toEqual([
      'mock: UserChip signed out',
      'mock: RequireAuth signed out, a page',
      'mock: RequireAuth signed out, inline',
      'mock: Nav signed out, desktop',
    ]);
    for (const c of opened) {
      const frames = fromGoldens(goldens, c.id)?.frames.filter((f) => f.dom.includes('"Mock login (dev only).')) ?? [];
      expect(
        frames.every((f) => f.dom.includes('"Loading the mock…"')),
        c.id,
      ).toBe(true);
    }
  });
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
