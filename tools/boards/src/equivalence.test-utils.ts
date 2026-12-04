// What the board's equivalence tests share: the goldens' provenance, one recording per case, every
// case played on the page against its recording (D44, D60, the theme's tokens resolved), and the
// page's Kit.
import { loadLandFor } from '@tpg-kit/geocoder';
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
import { installTestSite, portFrame } from './boards.site.test-utils';
import { CLOCK, grouped, type Kit } from './cases.test-utils';

/** The dark theme's channels: a colour that is a token reference (D38) is written as the colour it resolves to. */
export const CHANNELS = Object.fromEntries(COLOR_TOKENS.map((t) => [t, channels(THEMES[DEFAULT_THEME][t])]));

/** The page's Kit: the page, the site's frame, and @tpg-kit/geocoder's coastline. */
export const portKit = (Leaderboard: Kit['Leaderboard']): Kit => ({
  Leaderboard,
  Frame: portFrame(),
  loadLand: (points) => loadLandFor(points),
});

/** The test site: the board and these (the verifier, or none); Date frozen at the cases' clock. */
export function onTheTestSite(extra: ToolManifest[], options: { dev?: boolean; name?: string } = {}): void {
  beforeAll(() => {
    installTestSite(extra, options);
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

  describe('the page records what the golden holds', () => {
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
