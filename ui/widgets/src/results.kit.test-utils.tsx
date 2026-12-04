// The results widgets as a Kit (results.cases.test-utils.tsx): rendered under the services'
// own provider.
import {
  ImportModal,
  Leaderboard,
  LeaderboardItemGroup,
  LeaderboardItemMidpoint,
  LeaderboardItemPoint,
  PointDetailRow,
  ServicesProvider,
  SIMULATION_CONFIGS,
  SimulatorCard,
  SimulatorContent,
  useLeaderboard,
  useShowMore,
} from './index';
import { createMockServices } from './mock';
import type { Kit } from './results.cases.test-utils';

export const kit: Kit = {
  Leaderboard,
  LeaderboardItemPoint,
  LeaderboardItemMidpoint,
  LeaderboardItemGroup,
  PointDetailRow,
  useLeaderboard,
  useShowMore,
  SimulatorContent,
  SimulatorCard,
  SIMULATION_CONFIGS,
  ImportModal,
  createMockServices,
  Provide: (p) => <ServicesProvider services={p.services}>{p.children}</ServicesProvider>,
};
