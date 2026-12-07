// The classic Closest tests' kit: the page, the Frame it's mounted in and the stores a page load finds,
// on a test site with Cellery's name and the Worker backend. A test file declares the mocks of
// closest.mocks.test-utils.ts first: this module imports the page, and so everything they stand in for.
import { MapSettingsProvider } from '@tpg-kit/map';
import { createMockMapSettings } from '@tpg-kit/map/mock';
import { installSite } from '@tpg-kit/shell';
import { type Services, ServicesProvider } from '@tpg-kit/widgets';
import { createMockServices } from '@tpg-kit/widgets/mock';
import type { JSX } from '@solidjs/web';
import { afterAll, beforeAll, vi } from 'vitest';
import { COLOR_TOKENS, channels, DEFAULT_THEME, THEMES } from '../../../packages/tokens/src/index';
import Closest from './Closest';
import type { Kit } from './closest.cases.test-utils';
import * as w from './closest.world.test-utils';
import * as closest from './stores/closest';
import * as kmlOverlay from './stores/kml-overlay';
import * as polygonFilter from './stores/polygon-filter';
import * as targets from './stores/targets';
import tools from './tool';

/** The dark theme's channels: the widgets' colours that became token references (D38) resolve to the recorded literals. */
export const CHANNELS = Object.fromEntries(COLOR_TOKENS.map((t) => [t, channels(THEMES[DEFAULT_THEME][t])]));

/** The test's Frame: the site's services with the world's settings, and the map's settings (the mock's). */
function portFrame(): (props: { children: JSX.Element }) => JSX.Element {
  const { services } = createMockServices();
  const theirs: Services = {
    ...services,
    settings: {
      ...services.settings,
      mapTheme: w.mapTheme,
      distanceFormat: w.distanceFormat,
      formatDistance: w.formatDistance,
      convertDistance: w.convertDistance,
      kmFromDisplay: w.kmFromDisplay,
      getDistanceUnitLabel: w.getDistanceUnitLabel,
    },
  };
  const { settings } = createMockMapSettings();
  return (props) => (
    <ServicesProvider services={theirs}>
      <MapSettingsProvider settings={settings}>{props.children}</MapSettingsProvider>
    </ServicesProvider>
  );
}

/** The kit: one Frame for the file's cases, and the page's stores. */
export const kit: Kit = { Closest, Frame: portFrame(), stores: { closest, targets, polygonFilter, kmlOverlay } };

/** Installs the test site: Cellery's name, the tool, the Worker backend; no network. What it returns puts the network back. */
export function installTestSite(): () => void {
  vi.stubGlobal(
    'fetch',
    vi.fn(() => Promise.resolve(new Response('', { status: 503 }))),
  );
  installSite({
    name: "Cellery's TPG Tools",
    description: 'For the classic Closest tests.',
    home: '/analysis/proximity',
    nav: [{ id: 'analysis', label: 'Analysis', color: 'accent-blue', icon: 'M0 0', defaultPath: '/analysis/proximity' }],
    tools,
    backend: { kind: 'worker', url: 'https://api.example.invalid', discordClientId: 'test-client-id' },
  });
  return () => vi.unstubAllGlobals();
}

/** The test site, installed before the file's tests. */
export function onTheTestSite(): void {
  let undo = () => {};
  beforeAll(() => {
    undo = installTestSite();
  });
  afterAll(() => undo());
}
