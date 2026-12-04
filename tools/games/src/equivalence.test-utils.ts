// What the Games equivalence tests share: the goldens' provenance, one recording per case, every case
// played on the pages against its recording (D44, D60, the theme's tokens resolved), and the pages'
// Kit. Each test file mocks the site's modules itself (vi.mock is hoisted only in the test file;
// games.mocks.test-utils.ts lists them) and calls `equivalence` with its cases.
import type { ToolManifest } from '@tpg-kit/shell';
import { COLOR_TOKENS, channels, DEFAULT_THEME, THEMES } from '@tpg-kit/tokens';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  type Case,
  expectSource,
  firstDifference,
  fromGoldens,
  type GoldenRecorder,
  type Goldens,
  play,
  recording,
} from '../../../tooling/vitest/equiv.test-utils';
import { CLOCK, grouped, type Kit } from './cases.test-utils';
import { installTestSite, portFrame } from './games.site.test-utils';

/**
 * The dark theme's channels: a colour that is a token reference (D38; the Hero's glow is
 * `rgb(var(--tpg-accent-yellow) / 0.18)`) is written as the colour it resolves to, as ui/widgets' own
 * equivalence tests write it.
 */
export const CHANNELS = Object.fromEntries(COLOR_TOKENS.map((t) => [t, channels(THEMES[DEFAULT_THEME][t])]));

const notHere = () => {
  throw new Error('not this page');
};

/** The pages' Kit: these pages, the others refusing, the routes' `:id` params (D60), and the site's frame. */
export const portKit = (pages: Partial<Kit>): Kit => ({
  GamesOverview: notHere,
  GamePage: notHere,
  SeasonPage: notHere,
  PlayerPage: notHere,
  Admin: notHere,
  SeasonExplorer: notHere,
  SeasonStats: notHere,
  params: { game: 'id', player: 'id' },
  Frame: portFrame(),
  ...pages,
});

/** The test site: the Games tool and these (the boards, or none); Date frozen at the cases' clock. */
export function onTheTestSite(extra: ToolManifest[]): void {
  beforeAll(() => {
    installTestSite(extra);
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(CLOCK);
  });
  afterAll(() => {
    vi.useRealTimers();
  });
}

/** `recorder` records each case in record mode (TPG_RECORD_GOLDENS=1: tooling/vitest/goldens.test-utils.ts), and the goldens are not read. */
export function equivalence(goldens: Goldens, all: Case[], recorder: GoldenRecorder): void {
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

    it('hold no run of 17 digits or more (D24)', () => {
      expect(JSON.stringify(goldens)).not.toMatch(/\d{17}/);
    });
  });

  describe('the pages record what the golden holds', () => {
    for (const c of all)
      it(c.id, async () => {
        const got = grouped(await play(c, { channels: CHANNELS }));
        if (recorder.record(c.id, got)) return;
        const want = fromGoldens(goldens, c.id);
        expect(want).toBeDefined();
        expect(firstDifference(want!, got)).toBeNull();
      });
  });
}
