// @tpg-kit/widgets: the TPG components. They read site-wide state only through useServices() (D45),
// a tool's own state comes in as props, and the board's look is `@tpg-kit/widgets/leaderboard.css`.
// The mock services for the gallery and the tests are `@tpg-kit/widgets/mock`, never imported here.

// ─── the services, and the pilots ───
export {
  type AliasService,
  type AuthService,
  type DiscordGuild,
  type MapTheme,
  type PlayerSource,
  type PlayerSources,
  type ServerRegistry,
  type Services,
  ServicesProvider,
  type SettingsService,
  type StoredUpload,
  type TpgServer,
  useServices,
  type WidgetStorage,
} from './services';
export { AirgapBadge } from './fairdraw/AirgapBadge';
export { EntropyProgress } from './fairdraw/EntropyProgress';
export { ManualBeacon } from './fairdraw/ManualBeacon';
export { useVoronoiGate, VORONOI_WARNING_THRESHOLD, type VoronoiGate } from './hooks/useVoronoiGate';
export { AddPointModal, type AddPointModalProps } from './ui/AddPointModal';
export { BackendSuggestionModal } from './ui/BackendSuggestionCard';
export { VoronoiWarningModal } from './ui/VoronoiWarningModal';

// ─── the target widgets ───
export { CoordinateInput, type CoordinateInputProps } from './ui/CoordinateInput';
export { TargetCard, type TargetCardProps } from './ui/TargetCard';
export {
  createRoundSource,
  newerFollowedRound,
  payloadForApiRound,
  payloadForBoardRound,
  ProvenanceBar,
  resolveRoundPayload,
  type RoundApi,
  type RoundImportPayload,
  type RoundRef,
  type RoundSource,
} from './ui/TargetRoundImport';
export { getCoordKey, type LocationInfo, useLocationCache } from './hooks/useLocationCache';
export { sigOfEntries, type TargetRecentState, useTargetRecents } from './hooks/useTargetRecents';
export type { RoundProvenance, TargetEntry } from './types';

// ─── the data-source widgets ───
export { DataSourcePicker } from './DataSourcePicker';
export { UserSearch, type UserSearchProps } from './UserSearch';
export { TrackerPausedNotice } from './community/TrackerPausedNotice';
export { PolygonFilter, type PolygonFilterProps } from './PolygonFilter';
export type { PolygonFilterWidgetState } from './PolygonFilter/PolygonFilter';

// ─── the results widgets ───
export {
  type AccentColor,
  Leaderboard,
  LeaderboardItemGroup,
  type LeaderboardItemGroupProps,
  LeaderboardItemMidpoint,
  type LeaderboardItemMidpointProps,
  LeaderboardItemPoint,
  type LeaderboardItemPointProps,
  type LeaderboardProps,
  PointDetailRow,
  useLeaderboard,
  useShowMore,
} from './features/Leaderboard';
export {
  type CoverageResult,
  type DistanceResult,
  type GauntletResult,
  SIMULATION_CONFIGS,
  type SimulationParticipant,
  type SimulationTypeConfig,
  SimulatorCard,
  type SimulatorCardProps,
  SimulatorContent,
  type SimulatorContentProps,
  type TPGResult,
} from './features/Simulator';
export { ImportModal, type ImportModalProps } from './ui/ImportModal';

// ─── the Datasets components ───
export {
  DatasetsPlayers,
  type DatasetsPlayersProps,
  DatasetsTeams,
  type DatasetsTeamsProps,
  EntityCard,
  type EntityCardProps,
  TeamManagementModal,
  type TeamManagementModalProps,
} from './features/Datasets';
export type { PlayersPolygonFilter, PlayersRoster } from './features/Datasets/DatasetsPlayers';
export type { TeamsRoster } from './features/Datasets/DatasetsTeams';
export type { GroupsRoster } from './features/Datasets/TeamManagementModal';

// ─── the community and Games cards ───
export { CommunityCsvCard } from './community/CommunityCsvCard';
export { DisclaimerBanner } from './community/DisclaimerBanner';
export { PublishFromEditorPicker, type PublishPick } from './community/PublishFromEditorPicker';
export { ServerSelect } from './community/ServerSelect';
export { VisibilityBadge } from './community/VisibilityBadge';
export { VisibilityPanel } from './community/VisibilityPanel';
export { ShareLinkButton } from './ui/ShareLinkButton';
// The Games cards, through the folder's barrel (features/Games/index.ts).
export {
  Avatar,
  Collapsible,
  FormatChip,
  GameCard,
  Hero,
  LiveBadge,
  OverviewCard,
  PreGamePanel,
  RoundLeaderboard,
  type RoundSelection,
  RoundSelector,
  SeasonCard,
  type SeasonWinner,
  SoonBadge,
  Stat,
  StandingsTable,
  SubmissionTag,
  type SubStatus,
  useCountUp,
} from './features/Games';

// ─── the map widgets ───
export { GamesMap, type MapField } from './features/Games';
export { CommunityMap } from './community/CommunityMap';
export { MapPreviewModal } from './community/MapPreviewModal';

// ─── the tools' shared pieces (D47, D59) ───
// A page's target store, beside TargetCard (D47); the board's and the Games pages' player picker; and
// the World Cup's territory map with its two percentage formats, which the board uses too (D59).
export { createTargetStore } from './ui/targetStore';
export { type ComboOption, PlayerCombobox } from './board/PlayerCombobox';
export { fmtPct, fmtStrength, TerritoryMap } from './board/TerritoryMap';
