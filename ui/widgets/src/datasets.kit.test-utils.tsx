// The Datasets components as a Kit (datasets.cases.test-utils.tsx): rendered under the
// services' own provider, with @tpg-kit/base's palette for the fakes' colours.
import { getColor } from '@tpg-kit/base';
import type { Kit } from './datasets.cases.test-utils';
import { DatasetsPlayers, DatasetsTeams, EntityCard, ServicesProvider, TeamManagementModal } from './index';
import { createMockServices } from './mock';

export const kit: Kit = {
  DatasetsPlayers,
  DatasetsTeams,
  EntityCard,
  TeamManagementModal,
  getColor: (index) => getColor(index),
  createMockServices,
  Provide: (p) => <ServicesProvider services={p.services}>{p.children}</ServicesProvider>,
};
