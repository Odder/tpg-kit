// The classic Midpoint tests' kit: the five pages, the Frame around each and the reset of the stores
// they share, on a test site with Cellery's name and a data folder. A test file declares the mocks of
// midpoint.mocks.test-utils.ts first: this module imports the pages, and so everything they stand in for.
import { installSite } from '@tpg-kit/shell';
import { ServicesProvider } from '@tpg-kit/widgets';
import { createMockServices } from '@tpg-kit/widgets/mock';
import type { JSX } from '@solidjs/web';
import { afterAll, beforeAll } from 'vitest';
import { COLOR_TOKENS, channels, DEFAULT_THEME, THEMES } from '../../../packages/tokens/src/index';
import MidpointCities from './MidpointCities';
import MidpointContours from './MidpointContours';
import MidpointEgg from './MidpointEgg';
import MidpointMulti from './MidpointMulti';
import MidpointSingle from './MidpointSingle';
import type { Kit } from './midpoint.cases.test-utils';
import * as w from './midpoint.world.test-utils';
import * as analysis from './stores/analysis';
import { midpointTargets } from './stores/targets';
import tools from './tool';

/** The dark theme's channels: the real Leaderboard's colours are token references (D38) that keep the recorded values. */
export const CHANNELS = Object.fromEntries(COLOR_TOKENS.map((t) => [t, channels(THEMES[DEFAULT_THEME][t])]));

/** The widgets' services the real Leaderboard reads: the mock's, with the world's distances (made once the site is there). */
let ServicesFrame: (props: { children: JSX.Element }) => JSX.Element = (p) => p.children;
function Frame(props: { children: JSX.Element }): JSX.Element {
  return <ServicesFrame>{props.children}</ServicesFrame>;
}

export const kit: Kit = {
  pages: { single: MidpointSingle, multi: MidpointMulti, cities: MidpointCities, egg: MidpointEgg, contours: MidpointContours },
  Frame,
  reset: () => {
    analysis.setTeams(() => []);
    midpointTargets.setTargets(() => [{ id: 'reset', input: '', coord: null, lineEndInput: '', lineEnd: null }]);
    midpointTargets.setTargetMode('point');
    midpointTargets.setCircleRadius(500);
  },
};

/** Installs the test site (the locale pinned, as the recording's was) and the Frame's services. What it returns unpins the locale. */
export function installTestSite(): () => void {
  const unpin = w.pinLocale();
  installSite({
    name: "Cellery's TPG Tools",
    description: 'For the Midpoint tests.',
    home: '/midpoint/single',
    nav: [{ id: 'analysis', label: 'Analysis', color: 'accent-blue', icon: 'M0 0', defaultPath: '/analysis/proximity' }],
    tools,
    backend: { kind: 'worker', url: 'https://api.example.invalid', discordClientId: 'test-client-id' },
    platform: { dataUrl: w.SITE_DATA },
  });
  const { services } = createMockServices();
  const theirs = {
    ...services,
    settings: {
      ...services.settings,
      formatDistance: w.formatDistance,
      convertDistance: w.convertDistance,
      kmFromDisplay: w.kmFromDisplay,
      getDistanceUnitLabel: w.getDistanceUnitLabel,
    },
  };
  ServicesFrame = (p) => <ServicesProvider services={theirs}>{p.children}</ServicesProvider>;
  return unpin;
}

/** The test site, installed before the file's tests. */
export function onTheTestSite(): void {
  let undo = () => {};
  beforeAll(() => {
    undo = installTestSite();
  });
  afterAll(() => undo());
}
