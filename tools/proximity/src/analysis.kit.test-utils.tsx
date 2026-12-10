// The Analysis tests' kit: the page, the Frame it's mounted in, the redirects to it and the stores a page
// load finds, on a test site with Cellery's home and the Worker backend. A test file declares the mocks
// of analysis.mocks.test-utils.ts first: this module imports the page, and so everything they stand in
// for.
import { MapSettingsProvider } from '@tpg-kit/map';
import { createMockMapSettings } from '@tpg-kit/map/mock';
import { installedSite, installSite } from '@tpg-kit/shell';
import { type Services, ServicesProvider } from '@tpg-kit/widgets';
import { createMockServices } from '@tpg-kit/widgets/mock';
import { useLocation, useNavigate } from '@solidjs/router';
import type { JSX } from '@solidjs/web';
import { type Component, untrack } from 'solid-js';
import { afterAll, beforeAll, vi } from 'vitest';
import { COLOR_TOKENS, channels, DEFAULT_THEME, THEMES } from '../../../packages/tokens/src/index';
import { redirectHref } from '../../../ui/shell/src/redirect';
import Analysis from './Analysis';
import * as setups from './analysis/setups';
import type { Kit } from './analysis.cases.test-utils';
import * as w from './analysis.world.test-utils';
import * as kmlOverlay from './stores/kml-overlay';
import * as polygonFilter from './stores/polygon-filter';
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

/** The shell's redirect (ShellApp.tsx's redirectTo, which isn't exported: analysis.equivalence.test.tsx holds it to this). */
function redirectTo(to: string): Component {
  return () => {
    const location = useLocation();
    const navigate = useNavigate();
    // Read once, never followed: the redirect leaves from where the visitor is as it's set up.
    navigate(
      untrack(() => redirectHref(to, location)),
      { replace: true },
    );
    return null;
  };
}

const [proximity] = tools;
export const HOME = '/analysis/proximity';

/** Installs the test site: Cellery's home, the tool, the Worker backend; no network. What it returns puts the network back. */
export function installTestSite(): () => void {
  vi.stubGlobal(
    'fetch',
    vi.fn(() => Promise.resolve(new Response('', { status: 503 }))),
  );
  installSite({
    name: "Cellery's TPG Tools",
    description: 'For the Analysis tests.',
    home: HOME,
    nav: [{ id: 'analysis', label: 'Analysis', color: 'accent-blue', icon: 'M0 0', defaultPath: HOME }],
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

/** The site's home and the manifest's redirects to the page, as the shell routes them. */
export const redirects = (): Record<string, string> => ({
  '/': installedSite().home,
  ...Object.fromEntries(Object.entries(proximity.redirects ?? {}).filter(([, to]) => to === HOME)),
});

/** A kit for one case: a Frame of its own, on the site as installed. */
export const kit = (): Kit => ({ Analysis, Frame: portFrame(), redirects: redirects(), redirectTo, stores: { polygonFilter, kmlOverlay, setups } });
