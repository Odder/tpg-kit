// The results widgets' exported types and signatures, pinned at the type level (`pnpm typecheck`
// compiles it) against the shapes transcribed below. The distances' format, the stored heights and
// the URL come through the services and @tpg-kit/browser, never a prop. The Simulator's result types
// are @tpg-kit/format's too (its simulator-types.ts holds them), so a page can hand the formatters
// what the Simulator shows.
import type {
  CoverageResult as FormatCoverageResult,
  DistanceResult as FormatDistanceResult,
  GauntletResult as FormatGauntletResult,
  TPGResult as FormatTPGResult,
} from '@tpg-kit/format';
import type { ClosestGroup, ClosestGroupMember, Coordinate, Point } from '@tpg-kit/geo';
import type { URLState } from '@tpg-kit/links';
import type { JSX } from '@solidjs/web';
import type { Accessor, Setter } from 'solid-js';
import { describe, expectTypeOf, it } from 'vitest';
import type {
  AccentColor,
  CoverageResult,
  DistanceResult,
  GauntletResult,
  ImportModalProps,
  LeaderboardItemGroupProps,
  LeaderboardItemMidpointProps,
  LeaderboardItemPointProps,
  LeaderboardProps,
  PointDetailRow,
  SIMULATION_CONFIGS,
  SimulationParticipant,
  SimulationTypeConfig,
  SimulatorCardProps,
  SimulatorContentProps,
  TPGResult,
  useLeaderboard,
  useShowMore,
} from './index';

type OldAccentColor = 'green' | 'blue' | 'orange';
/** useLeaderboard's result. */
interface OldLeaderboardContextValue {
  selectedIndex: Accessor<number | null>;
  select: (index: number | null) => void;
  highlightCount: number;
  accentColor: OldAccentColor;
}
interface OldLeaderboardProps {
  selectedIndex: Accessor<number | null>;
  setSelectedIndex: Setter<number | null> | Setter<number>;
  highlightCount?: number;
  accentColor?: OldAccentColor;
  initialHeight?: number;
  minHeight?: number;
  heightStorageKey?: string;
  totalCount?: number;
  visibleCount?: number;
  onShowMore?: () => void;
  children: JSX.Element;
}
interface OldLeaderboardItemPointProps {
  index: number;
  point: Point;
  distance: number;
  getCachedLocation: (coord: Coordinate) => string | undefined;
  entity?: { name: string; color: string };
  matchedTargetIndex?: number;
  isMultiTarget?: boolean;
}
interface OldLeaderboardItemMidpointProps {
  index: number;
  pointA: Point;
  pointB: Point;
  midpoint: Point;
  distance?: number;
  distanceAB: number;
  getCachedLocation: (coord: Coordinate) => string | undefined;
  entity?: { name: string; color: string };
  matchedTargetIndex?: number;
  isMultiTarget?: boolean;
}
interface OldLeaderboardItemGroupProps {
  index: number;
  group: ClosestGroup;
  member: ClosestGroupMember;
  point: Point;
  distance: number;
  getCachedLocation: (coord: Coordinate) => string | undefined;
  matchedTargetIndex?: number;
  isMultiTarget?: boolean;
}
interface OldPointDetailRowProps {
  label?: string;
  description?: string;
  location?: string;
  lat: number;
  lng: number;
  dotColor: string;
}

interface OldSimulationParticipant {
  id: string;
  name: string;
  color: string;
}
interface OldTPGResult {
  participant: OldSimulationParticipant;
  configurationsPlayed: number;
  avgPosition: number;
  avgPoints: number;
  winRate: number;
  podiumRate: number;
  positionDistribution: number[];
}
interface OldCoverageResult {
  participant: OldSimulationParticipant;
  totalWins: number;
  landWins: number;
  totalPercent: number;
  landPercent: number;
}
interface OldDistanceResult {
  participant: OldSimulationParticipant;
  avgDistance: number;
  avgLandDistance: number;
}
interface OldGauntletResult {
  participant: OldSimulationParticipant;
  gauntletsPlayed: number;
  avgRank: number;
  winRate: number;
  avgRoundsLasted: number;
  rankDistribution: number[];
}
interface OldSimulationTypeConfig {
  id: string;
  label: string;
  description: string;
  accentColor: 'green' | 'blue';
  inputLabel: string;
  inputMin: number;
  inputMax: number;
  inputStep: number;
  defaultValue: number;
}
interface OldSimulatorContentProps {
  simulationTypes: OldSimulationTypeConfig[];
  simulationType: Accessor<string>;
  setSimulationType: Setter<string>;
  isSimulating: Accessor<boolean>;
  simulationProgress: Accessor<number>;
  runSimulation: () => void;
  inputValue: Accessor<number>;
  setInputValue: Setter<number>;
  tpgResults: Accessor<OldTPGResult[]>;
  coverageResults: Accessor<OldCoverageResult[]>;
  distanceResults: Accessor<OldDistanceResult[]>;
  gauntletResults: Accessor<OldGauntletResult[]>;
  totalLandSamples: Accessor<number>;
  headerContent?: JSX.Element;
}
interface OldSimulatorCardProps extends OldSimulatorContentProps {
  title?: string;
  storageKey?: string;
  defaultCollapsed?: boolean;
}
/** Five presets, each `accentColor` a literal type. */
interface OldConfig<A extends 'green' | 'blue'> {
  id: string;
  label: string;
  description: string;
  accentColor: A;
  inputLabel: string;
  inputMin: number;
  inputMax: number;
  inputStep: number;
  defaultValue: number;
}

interface OldImportModalProps {
  isOpen: boolean;
  state: URLState | null;
  onClose: () => void;
  onApply: (state: URLState) => void;
}

describe('the pinned shapes and signatures (a type-level test)', () => {
  it('the leaderboard', () => {
    expectTypeOf<AccentColor>().toEqualTypeOf<OldAccentColor>();
    expectTypeOf<LeaderboardProps>().toEqualTypeOf<OldLeaderboardProps>();
    expectTypeOf<LeaderboardItemPointProps>().toEqualTypeOf<OldLeaderboardItemPointProps>();
    expectTypeOf<LeaderboardItemMidpointProps>().toEqualTypeOf<OldLeaderboardItemMidpointProps>();
    expectTypeOf<LeaderboardItemGroupProps>().toEqualTypeOf<OldLeaderboardItemGroupProps>();
    expectTypeOf<Parameters<typeof PointDetailRow>[0]>().toEqualTypeOf<OldPointDetailRowProps>();
    expectTypeOf<ReturnType<typeof useLeaderboard>>().toEqualTypeOf<OldLeaderboardContextValue>();
    expectTypeOf<Parameters<typeof useShowMore>>().toEqualTypeOf<[total: Accessor<number>, pageSize?: number]>();
    expectTypeOf<ReturnType<typeof useShowMore>['visibleCount']>().toEqualTypeOf<Accessor<number>>();
    // the setter's result: the new count (setVisibleCount returns it)
    expectTypeOf<ReturnType<typeof useShowMore>['showMore']>().toEqualTypeOf<() => number>();
    expectTypeOf(null as unknown as ReturnType<typeof useShowMore>['slice']).toEqualTypeOf<<T>(arr: T[]) => T[]>();
  });

  it('the Simulator', () => {
    expectTypeOf<SimulationParticipant>().toEqualTypeOf<OldSimulationParticipant>();
    expectTypeOf<TPGResult>().toEqualTypeOf<OldTPGResult>();
    expectTypeOf<CoverageResult>().toEqualTypeOf<OldCoverageResult>();
    expectTypeOf<DistanceResult>().toEqualTypeOf<OldDistanceResult>();
    expectTypeOf<GauntletResult>().toEqualTypeOf<OldGauntletResult>();
    expectTypeOf<SimulationTypeConfig>().toEqualTypeOf<OldSimulationTypeConfig>();
    expectTypeOf<SimulatorContentProps>().toEqualTypeOf<OldSimulatorContentProps>();
    expectTypeOf<SimulatorCardProps>().toEqualTypeOf<OldSimulatorCardProps>();
    expectTypeOf<typeof SIMULATION_CONFIGS>().toEqualTypeOf<{
      teamTPG: OldConfig<'green'>;
      tpg: OldConfig<'green'>;
      coverage: OldConfig<'blue'>;
      distance: OldConfig<'blue'>;
      gauntlet: OldConfig<'green'>;
    }>();
  });

  it('the Simulator’s result types are @tpg-kit/format’s', () => {
    expectTypeOf<TPGResult>().toEqualTypeOf<FormatTPGResult>();
    expectTypeOf<CoverageResult>().toEqualTypeOf<FormatCoverageResult>();
    expectTypeOf<DistanceResult>().toEqualTypeOf<FormatDistanceResult>();
    expectTypeOf<GauntletResult>().toEqualTypeOf<FormatGauntletResult>();
  });

  it('the import modal', () => {
    expectTypeOf<ImportModalProps>().toEqualTypeOf<OldImportModalProps>();
  });
});
