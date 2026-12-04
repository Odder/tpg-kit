// The target widgets as a Kit (targets.cases.test-utils.tsx): rendered under the services'
// own provider.
import { parseCoordinate } from '@tpg-kit/geo';
import { CoordinateInput, getCoordKey, ServicesProvider, TargetCard, useLocationCache, useTargetRecents } from './index';
import { createMockServices } from './mock';
import type { Kit } from './targets.cases.test-utils';

export const kit: Kit = {
  TargetCard,
  CoordinateInput,
  useTargetRecents,
  useLocationCache,
  getCoordKey,
  parseCoordinate,
  createMockServices,
  Provide: (p) => <ServicesProvider services={p.services}>{p.children}</ServicesProvider>,
};
