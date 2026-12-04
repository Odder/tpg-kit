// The data-source widgets as a Kit (datasources.cases.test-utils.tsx): rendered under the
// services' own provider.
import type { Kit } from './datasources.cases.test-utils';
import { DataSourcePicker, PolygonFilter, ServicesProvider, TrackerPausedNotice, UserSearch } from './index';
import { createMockServices } from './mock';

export const kit: Kit = {
  DataSourcePicker,
  UserSearch,
  TrackerPausedNotice,
  PolygonFilter,
  createMockServices,
  Provide: (p) => <ServicesProvider services={p.services}>{p.children}</ServicesProvider>,
};
