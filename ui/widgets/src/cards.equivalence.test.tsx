// The community and Games cards against their goldens (D44): every case in
// cards.cases.test-utils.tsx, played over the mock services, must record exactly what the goldens
// hold (__fixtures__/cards-goldens.json): the same <body> after every step, the same body style, the
// same callback
// calls (the share sheet, the clipboard, the frames cancelled among them) and the same localStorage
// (the services' storage here, as the shell passes it: Collapsible's remembered states).
//
// Set up as when recorded: Date frozen at the mock's epoch. A colour that is a token reference
// (`rgb(var(--tpg-text-muted))`, the Hero's glow, D38) is written with the dark theme's channels
// resolved, so the golden holds the colour itself.
import { MOCK_EPOCH } from '@tpg-kit/client/mock';
import { COLOR_TOKENS, channels, DEFAULT_THEME, THEMES } from '@tpg-kit/tokens';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import goldenFile from './__fixtures__/cards-goldens.json';
import { CLOCK, cases } from './cards.cases.test-utils';
import { kit } from './cards.kit.test-utils';
import { distinctFrames, firstDifference, fromGoldens, type Goldens, play, expectSource, goldenRecorder, recording, RUNS } from './equiv.test-utils';

const goldens = goldenFile as unknown as Goldens;
const all = cases(kit);
const recorder = goldenRecorder(import.meta.url, './__fixtures__/cards-goldens.json', { ids: all.map((c) => c.id), format: RUNS });
const CHANNELS = Object.fromEntries(COLOR_TOKENS.map((t) => [t, channels(THEMES[DEFAULT_THEME][t])]));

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
      'solid-js': '1.9.10',
      jsdom: '25.0.1',
      'vite-plugin-solid': '2.11.10',
      vitest: '4.0.16',
      'babel-preset-solid': '1.9.10',
      '@solidjs/router': '0.15.4',
    });
  });

  it('hold one recording per case, no more and no fewer', () => {
    const ids = all.map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(Object.keys(goldens.cases)).toEqual(ids);
  });

  it('cover every component and the hook', () => {
    const names = new Set(all.map((c) => c.id.split(/[ :]/)[0]));
    expect([...names].sort()).toEqual([
      'Avatar',
      'Collapsible',
      'CommunityCsvCard',
      'DisclaimerBanner',
      'GameCard',
      'Hero',
      'LiveBadge',
      'OverviewCard',
      'PreGamePanel',
      'PublishFromEditorPicker',
      'RoundLeaderboard',
      'RoundSelector',
      'SeasonCard',
      'ServerSelect',
      'ShareLinkButton',
      'SoonBadge',
      'StandingsTable',
      'Stat',
      'SubmissionTag',
      'VisibilityBadge',
      'VisibilityPanel',
      'useCountUp',
    ]);
  });

  it('pin what Collapsible stores: its own key, "1" or "0", nothing else', () => {
    const stored = Object.values(goldens.cases).flatMap((c) => Object.entries(c.storage));
    // the seeds a case left as they were, and what a toggle wrote
    expect(new Set(stored.map(([key]) => key))).toEqual(new Set(['games:collapse:7', 'games:collapse:8']));
    expect(new Set(stored.map(([, value]) => value))).toEqual(new Set(['1', '0', 'true', '']));
    const remembering = goldens.cases['Collapsible: remembering its state'];
    expect(remembering.storage).toEqual({ 'games:collapse:7': '1' });
  });

  it('show the share sheet, the copies and the frames as recorded', () => {
    const logs = Object.values(goldens.cases).flatMap((c) => c.log);
    expect(logs.filter((l) => l.startsWith('share ')).length).toBe(5);
    expect(logs).toContain('clipboard "http://localhost:3000/games/7?season=2"');
    expect(logs).toContain('warn Clipboard copy failed: Document is not focused.');
    expect(logs.filter((l) => / cancelled$/.test(l))).toEqual(['frame 3 cancelled', 'frame 6 cancelled', 'frame 3 cancelled']);
  });

  it('ran on the mock’s clock', () => {
    expect(CLOCK).toBe(MOCK_EPOCH);
    expect(Date.now()).toBe(MOCK_EPOCH);
  });
});

describe('each component renders and behaves as recorded', () => {
  for (const c of all)
    it(c.id, async () => {
      const got = await play(c, { channels: CHANNELS });
      if (recorder.record(c.id, got)) return;
      const want = fromGoldens(goldens, c.id);
      expect(want, 'a golden for this case').toBeDefined();
      expect(firstDifference(want!, got)).toBeNull();
      // The same frames step for step: a script that changed the DOM in the recording changes it
      // here too.
      expect(distinctFrames(got)).toBe(distinctFrames(want!));
      // the publish picker's poll case lives through three of its 2 s polls
    }, 20_000);
});
