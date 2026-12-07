// The frame against its goldens (D44): every Worker case in frame.cases.test-utils.tsx, played on
// the test site (frame.site.test-utils.tsx, installed here once, on the Worker), must record exactly
// what the goldens hold (__fixtures__/frame-goldens.json):
// the same <body> after every step, the same body style, the same log (where the router went, every
// fetch to Discord, where the browser was sent, console warnings, the page's own share) and the same
// localStorage (the session the sign-in kept).
//
// The two theme colours RequireAuth's artwork holds are the tokens' constants (D38), so they compare
// as they are.
//
// The other tools' components the Nav shows are placeholders: the test site's slots and, for the
// Settings modal, the mock of ./settings-modal below.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import goldenFile from '../__fixtures__/frame-goldens.json';
import { distinctFrames, firstDifference, fromGoldens, type Goldens, expectSource, goldenRecorder, RECORDED_WITH, recording, RUNS } from '../equiv.test-utils';
import { installSite } from '../site';
import { CLOCK, cases, playFrame } from './frame.cases.test-utils';
import { kit } from './frame.kit.test-utils';
import { frameSite } from './frame.site.test-utils';

vi.mock('./settings-modal', async () => ({ SettingsModal: (await import('./frame.stubs.test-utils')).SettingsModalStub }));

const goldens = goldenFile as unknown as Goldens;
const all = cases(kit);
const worker = all.filter((c) => c.group === 'worker');
/** Records the Worker cases; the mock ones are frame.mock.equivalence.test.tsx's. */
const recorder = goldenRecorder(import.meta.url, '../__fixtures__/frame-goldens.json', {
  ids: worker.map((c) => c.id),
  shared: all.map((c) => c.id),
  format: RUNS,
  recordedWith: [...RECORDED_WITH, '@solidjs/router'],
});
installSite(frameSite('worker'));

beforeAll(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(CLOCK);
});
afterAll(() => {
  vi.useRealTimers();
});

describe.skipIf(recording())('the goldens', () => {
  it('carry their source and the versions they were recorded with', () => {
    expectSource(goldens.source);
    expect(goldens.recordedWith).toEqual({
      'solid-js': '2.0.4',
      jsdom: '31.0.1',
      '@solidjs/vite-plugin': '3.0.1',
      vitest: '5.1.2',
      '@solidjs/web': '2.0.4',
      '@solidjs/router': '2.0.1',
    });
  });

  it('hold one recording per case, no more and no fewer, in order', () => {
    const ids = all.map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(Object.keys(goldens.cases)).toEqual(ids);
  });

  it('cover each component', () => {
    const names = new Set(worker.map((c) => c.id.split(':')[0]));
    expect([...names].sort()).toEqual([
      'AuthCallback',
      'AuthGate',
      'FrameError',
      'Nav',
      'PageError',
      'RequireAuth',
      'ShortRedirect',
      'StorageNotice',
      'UserChip',
    ]);
  });

  it('hold no run of 17 digits or more (D24)', () => {
    expect(JSON.stringify(goldens)).not.toMatch(/\d{17}/);
  });

  it('show the mock login form in no Worker case (D52)', () => {
    const showing = worker.filter((c) => fromGoldens(goldens, c.id)!.frames.some((f) => f.dom.includes('"Mock login (dev only).'))).map((c) => c.id);
    expect(showing).toEqual([]);
  });
});

describe('each component renders and behaves as recorded (on the Worker)', () => {
  for (const c of worker)
    it(c.id, async () => {
      const got = await playFrame(kit, c);
      if (recorder.record(c.id, got)) return;
      const want = fromGoldens(goldens, c.id);
      expect(want, 'a golden for this case').toBeDefined();
      expect(firstDifference(want!, got)).toBeNull();
      // The same frames step for step: a script that changed the DOM in the recording changes it
      // here too.
      expect(distinctFrames(got)).toBe(distinctFrames(want!));
    });
});
