// The Datasets components' props and their rosters, pinned at the type level (`pnpm typecheck`
// compiles it) against the shapes transcribed below. A tool's state comes in as one object prop under
// the store's own names (`roster`, and the polygon filter as `polygonFilter`, D45), so the tool passes
// the store module itself (`roster={closest}`).
import type { ClosestGroup, ClosestGroupMember, ClosestPlayer, PlayerData, Point, Team } from '@tpg-kit/geo';
import type { Accessor, JSX } from 'solid-js';
import type { createStore } from 'solid-js/store';
import { describe, expectTypeOf, it } from 'vitest';
import type {
  DatasetsPlayers,
  DatasetsPlayersProps,
  DatasetsTeams,
  DatasetsTeamsProps,
  EntityCard,
  EntityCardProps,
  GroupsRoster,
  PlayersPolygonFilter,
  PlayersRoster,
  PolygonFilterWidgetState,
  TeamManagementModal,
  TeamManagementModalProps,
  TeamsRoster,
} from './index';

// ─── the stores' exports, transcribed ───

/** `export const [players, setPlayers] = createStore<ClosestPlayer[]>([])` */
type OldPlayersStore = ReturnType<typeof createStore<ClosestPlayer[]>>;
/** `export const [groups, setGroups] = createStore<ClosestGroup[]>([])` */
type OldGroupsStore = ReturnType<typeof createStore<ClosestGroup[]>>;
/** `export const [teams, setTeams] = createStore<Team[]>([])` */
type OldTeamsStore = ReturnType<typeof createStore<Team[]>>;

/** stores/closest.ts, the exports DatasetsPlayers read. */
interface OldClosestPlayersExports {
  players: OldPlayersStore[0];
  setPlayers: OldPlayersStore[1];
  /** Returns the player added. */
  addPlayer: (player?: ClosestPlayer) => ClosestPlayer;
  removePlayer: (id: string) => void;
  updatePlayer: (playerId: string, data: Partial<PlayerData>) => void;
  savePlayersToStorage: () => void;
}
/** stores/closest.ts, the 12 group exports TeamManagementModal read. */
interface OldClosestGroupsExports {
  groups: OldGroupsStore[0];
  setGroups: OldGroupsStore[1];
  addGroup: (group?: ClosestGroup) => ClosestGroup;
  removeGroup: (id: string) => void;
  renameGroup: (id: string, name: string) => void;
  addMemberToGroup: (groupId: string, member?: ClosestGroupMember) => ClosestGroupMember;
  removeMemberFromGroup: (groupId: string, memberId: string) => void;
  toggleMemberEnabled: (groupId: string, memberId: string) => void;
  renameMember: (groupId: string, memberId: string, name: string) => void;
  updateMemberData: (groupId: string, memberId: string, data: Partial<PlayerData>) => void;
  reassignGroupColors: () => void;
  saveGroupsToStorage: () => void;
}
/** stores/analysis.ts, the exports DatasetsTeams read. */
interface OldAnalysisExports {
  teams: OldTeamsStore[0];
  setTeams: OldTeamsStore[1];
  /** Returns the team added. */
  addTeam: (team?: Team) => Team;
  removeTeam: (id: string) => void;
  updateTeamPlayer: (teamId: string, player: 'A' | 'B', data: Partial<PlayerData>) => void;
  saveTeamsToStorage: () => void;
}
/** The export DatasetsPlayers read beside what PolygonFilter reads. */
interface OldApplyPolygonFilter {
  applyPolygonFilter: (points: Point[], insideSet?: Set<string>) => Point[];
}
/** The store module as a tool imports it (`import * as closest`): these exports and many more. */
type OldClosestModule = OldClosestPlayersExports &
  OldClosestGroupsExports & {
    mode: Accessor<'single' | 'multi' | 'group'>;
    createPlayer: () => ClosestPlayer;
    reassignPlayerColors: () => void;
    resetClosest: () => void;
  };
type OldAnalysisModule = OldAnalysisExports & { createEmptyPlayer: () => PlayerData; resetAnalysis: () => void };

// ─── the roster types, transcribed (and the closest store's own ClosestPlayer) ───

interface OldPlayerData {
  source: 'user' | 'csv' | 'community' | null;
  name: string;
  discordId?: string;
  communityId?: string;
  points: Point[];
}
interface OldClosestPlayer {
  id: string;
  name: string;
  color: string;
  data: OldPlayerData;
}
interface OldTeam {
  id: string;
  name: string;
  color: string;
  playerA: OldPlayerData;
  playerB: OldPlayerData;
}
interface OldClosestGroupMember {
  id: string;
  name: string;
  enabled: boolean;
  data: OldPlayerData;
}
interface OldClosestGroup {
  id: string;
  name: string;
  color: string;
  members: OldClosestGroupMember[];
}

// ─── the props, transcribed ───

interface OldDatasetsPlayersProps {
  storageKey?: string;
}
interface OldDatasetsTeamsProps {
  storageKey?: string;
}
interface OldTeamManagementModalProps {
  isOpen: boolean;
  onClose: () => void;
}
/** The transcribed props, and the tool's state. */
interface OldDatasetsPlayersPropsWithState extends OldDatasetsPlayersProps {
  roster: PlayersRoster;
  polygonFilter: PlayersPolygonFilter;
}
interface OldDatasetsTeamsPropsWithState extends OldDatasetsTeamsProps {
  roster: TeamsRoster;
  polygonFilter: PolygonFilterWidgetState;
}
interface OldTeamManagementModalPropsWithState extends OldTeamManagementModalProps {
  roster: GroupsRoster;
}
interface OldEntityCardProps {
  name: string;
  color: string;
  summary?: string;
  isCollapsed: boolean;
  onToggle: () => void;
  onRemove: () => void;
  children: JSX.Element;
}

describe('the rosters are the stores’ transcribed exports (a type-level test)', () => {
  it('PlayersRoster: the closest store’s six player exports', () => {
    expectTypeOf<PlayersRoster>().toEqualTypeOf<OldClosestPlayersExports>();
  });

  it('TeamsRoster: the analysis store’s six team exports', () => {
    expectTypeOf<TeamsRoster>().toEqualTypeOf<OldAnalysisExports>();
  });

  it('GroupsRoster: the closest store’s 12 group exports', () => {
    expectTypeOf<GroupsRoster>().toEqualTypeOf<OldClosestGroupsExports>();
    expectTypeOf<keyof GroupsRoster>().toEqualTypeOf<keyof OldClosestGroupsExports>();
  });

  it('a tool passes the store module itself: `roster={closest}`, `roster={analysis}`', () => {
    expectTypeOf<OldClosestModule>().toMatchTypeOf<PlayersRoster>();
    expectTypeOf<OldClosestModule>().toMatchTypeOf<GroupsRoster>();
    expectTypeOf<OldAnalysisModule>().toMatchTypeOf<TeamsRoster>();
  });

  it('the players, teams and groups are the transcribed types (@tpg-kit/geo’s)', () => {
    expectTypeOf<PlayerData>().toEqualTypeOf<OldPlayerData>();
    expectTypeOf<ClosestPlayer>().toEqualTypeOf<OldClosestPlayer>();
    expectTypeOf<Team>().toEqualTypeOf<OldTeam>();
    expectTypeOf<ClosestGroupMember>().toEqualTypeOf<OldClosestGroupMember>();
    expectTypeOf<ClosestGroup>().toEqualTypeOf<OldClosestGroup>();
  });

  it('the polygon filters: DatasetsTeams’ is what PolygonFilter reads; DatasetsPlayers’ adds applyPolygonFilter', () => {
    expectTypeOf<DatasetsTeamsProps['polygonFilter']>().toEqualTypeOf<PolygonFilterWidgetState>();
    expectTypeOf<PlayersPolygonFilter>().toMatchTypeOf<PolygonFilterWidgetState>();
    expectTypeOf<Omit<PlayersPolygonFilter, keyof PolygonFilterWidgetState>>().toEqualTypeOf<OldApplyPolygonFilter>();
  });
});

describe('the pinned props (a type-level test)', () => {
  it('DatasetsPlayers: the pinned props, the roster and the polygon filter', () => {
    expectTypeOf<DatasetsPlayersProps>().toEqualTypeOf<OldDatasetsPlayersPropsWithState>();
    expectTypeOf<Parameters<typeof DatasetsPlayers>[0]>().toEqualTypeOf<DatasetsPlayersProps>();
  });

  it('DatasetsTeams: the pinned props, the roster and the polygon filter', () => {
    expectTypeOf<DatasetsTeamsProps>().toEqualTypeOf<OldDatasetsTeamsPropsWithState>();
    expectTypeOf<Parameters<typeof DatasetsTeams>[0]>().toEqualTypeOf<DatasetsTeamsProps>();
  });

  it('TeamManagementModal: the pinned props and the roster', () => {
    expectTypeOf<TeamManagementModalProps>().toEqualTypeOf<OldTeamManagementModalPropsWithState>();
    expectTypeOf<Parameters<typeof TeamManagementModal>[0]>().toEqualTypeOf<TeamManagementModalProps>();
  });

  it('EntityCard: its pinned props', () => {
    expectTypeOf<EntityCardProps>().toEqualTypeOf<OldEntityCardProps>();
    expectTypeOf<Parameters<typeof EntityCard>[0]>().toEqualTypeOf<OldEntityCardProps>();
    expectTypeOf<ReturnType<typeof EntityCard>>().toEqualTypeOf<JSX.Element>();
  });
});
