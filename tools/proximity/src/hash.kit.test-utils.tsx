// The Hashed TPG tests' kit: the page and the Frame it's mounted in, on a test site with Cellery's home
// and the Worker backend. A test file declares the mocks of hash.mocks.test-utils.ts first: this module
// imports the page, and so everything they stand in for.
import { MapSettingsProvider } from '@tpg-kit/map';
import { createMockMapSettings } from '@tpg-kit/map/mock';
import { installSite } from '@tpg-kit/shell';
import { type Services, ServicesProvider } from '@tpg-kit/widgets';
import { createMockServices } from '@tpg-kit/widgets/mock';
import type { JSX } from '@solidjs/web';
import { afterAll, beforeAll, vi } from 'vitest';
import { COLOR_TOKENS, channels, DEFAULT_THEME, THEMES } from '../../../packages/tokens/src/index';
import Hash from './HashProximity';
import type { Kit } from './hash.cases.test-utils';
import * as w from './hash.world.test-utils';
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

/** Installs the test site: Cellery's home, the tool, the Worker backend; no network. What it returns puts the network back. */
export function installTestSite(): () => void {
  vi.stubGlobal(
    'fetch',
    vi.fn(() => Promise.resolve(new Response('', { status: 503 }))),
  );
  installSite({
    name: "Cellery's TPG Tools",
    description: 'For the Hashed TPG tests.',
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

/** A kit for one case: a Frame of its own. */
export const kit = (): Kit => ({ Hash, Frame: portFrame() });
