// The map widgets as a Kit (maps.cases.test-utils.tsx): rendered under both providers a page
// gives them, the services' (CommunityMap reads the map theme there, D45) and the map settings' (the
// ui/map components inside them read theirs, D46). A test file imports this only after
// `setDesktop()`, since the map components read the touch check when their modules load.
import { MapSettingsProvider } from '@tpg-kit/map';
import { createMockMapSettings } from '@tpg-kit/map/mock';
import { CommunityMap, GamesMap, MapPreviewModal, ServicesProvider } from './index';
import type { Kit } from './maps.cases.test-utils';
import { createMockServices } from './mock';

export const kit: Kit = {
  GamesMap,
  CommunityMap,
  MapPreviewModal,
  createMockServices,
  createMockMapSettings,
  Provide: (p) => (
    <ServicesProvider services={p.services}>
      <MapSettingsProvider settings={p.mapSettings}>{p.children}</MapSettingsProvider>
    </ServicesProvider>
  ),
};
