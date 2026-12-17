import { type Accessor, createMemo, createSignal, For, type Setter, Show } from 'solid-js';
import { Card } from '@tpg-kit/ui';
import { Leaderboard, LeaderboardItemGroup, useShowMore } from '@tpg-kit/widgets';
import { TeamManagementModal } from '@tpg-kit/widgets';
import { StrategyExplanationModal } from './StrategyExplanationModal';
import { StrategyDetailsModal } from './StrategyDetailsModal';
import {
  groups,
  toggleMemberEnabled,
  type ClosestGroup,
  type ClosestGroupMember,
} from '../stores/closest';
import * as closest from '../stores/closest';
import { formatDistance } from '@tpg-kit/shell/settings';
import type {
  StrategyAlgorithm,
  StrategyRecommendation,
  StrategyProgress,
  StrategyReportData,
} from '@tpg-kit/strategy';
import type { Coordinate } from '@tpg-kit/geo';
import type { GroupLeaderboardResult, MemberLeaderboardResult } from '../types';

export type GroupViewMode = 'best' | 'all' | 'grouped';

export interface GroupModeProps {
  leaderboard: () => GroupLeaderboardResult[];
  allPlayersLeaderboard: () => MemberLeaderboardResult[];
  groupedLeaderboard: () => MemberLeaderboardResult[];
  strategyRecommendations: Accessor<StrategyRecommendation[]>;
  strategyReport: Accessor<StrategyReportData | null>;
  strategyProgress: Accessor<StrategyProgress>;
  strategyMaxIterations: Accessor<number>;
  setStrategyMaxIterations: (n: number) => void;
  strategyAlgorithm: Accessor<StrategyAlgorithm>;
  setStrategyAlgorithm: (a: StrategyAlgorithm) => void;
  onRecomputeStrategy: () => void;
  myGroupId: Accessor<string | null>;
  setMyGroupId: (id: string | null) => void;
  viewMode: Accessor<GroupViewMode>;
  setViewMode: Setter<GroupViewMode>;
  selectedIndex: Accessor<number | null>;
  setSelectedIndex: Setter<number | null>;
  getCachedLocation: (coord: Coordinate) => string | undefined;
  hasTarget: boolean;
  isPageReady: Accessor<boolean>;
  loadingStatus: Accessor<string>;
  validGroupsCount: number;
  isMultiTarget?: boolean;
}

const TEAM_COLLAPSE_STORAGE_KEY = 'closest_group_team_expanded';

function loadExpandedTeams(): Set<string> {
  try {
    const stored = localStorage.getItem(TEAM_COLLAPSE_STORAGE_KEY);
    if (!stored) return new Set();
    const parsed = JSON.parse(stored);
    return Array.isArray(parsed) ? new Set(parsed) : new Set();
  } catch {
    return new Set();
  }
}

function saveExpandedTeams(ids: Set<string>) {
  try {
    localStorage.setItem(TEAM_COLLAPSE_STORAGE_KEY, JSON.stringify(Array.from(ids)));
  } catch {}
}

export function GroupMode(props: GroupModeProps) {
  const [modalOpen, setModalOpen] = createSignal(false);
  const [expandedTeams, setExpandedTeams] = createSignal<Set<string>>(loadExpandedTeams());

  const toggleTeamExpanded = (id: string) => {
    setExpandedTeams(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      saveExpandedTeams(next);
      return next;
    });
  };

  // Leaderboard data depends on active view
  const activeLeaderboard = () => {
    const view = props.viewMode();
    if (view === 'all') return props.allPlayersLeaderboard();
    if (view === 'grouped') return props.groupedLeaderboard();
    return props.leaderboard();
  };

  // member.id → best distance-to-target (from already-computed allPlayersLeaderboard).
  // Disabled members are absent (the scoring effect skips them).
  const memberScoreMap = createMemo(() => {
    const map = new Map<string, MemberLeaderboardResult>();
    for (const r of props.allPlayersLeaderboard()) {
      map.set(r.member.id, r);
    }
    return map;
  });

  const pagination = useShowMore(() => activeLeaderboard().length, 20);

  return (
    <>
      {/* Teams card with expandable team rows + member toggles */}
      <Card
        title="Teams"
        collapsible
        storageKey="closest_group_teams"
        keepMounted
        headerRight={
          <div class="flex items-center gap-2 text-xs">
            <span class="text-text-primary">{groups.length}</span>
            <span class="text-text-muted">{groups.length === 1 ? 'team' : 'teams'}</span>
          </div>
        }
      >
        <div class="space-y-2">
          <Show
            when={groups.length > 0}
            fallback={
              <p class="text-xs text-text-muted">
                No teams yet. Click "Manage Teams" to paste from Excel or add teams manually.
              </p>
            }
          >
            <div class="space-y-1.5">
              <For each={groups}>
                {group => (
                  <TeamSidebarRow
                    group={group}
                    expanded={expandedTeams().has(group.id)}
                    onToggleExpanded={() => toggleTeamExpanded(group.id)}
                    getMemberScore={id => memberScoreMap().get(id)}
                    isMine={props.myGroupId() === group.id}
                    onMarkAsMine={() =>
                      props.setMyGroupId(props.myGroupId() === group.id ? null : group.id)
                    }
                  />
                )}
              </For>
            </div>
          </Show>

          <button
            class="w-full py-2 px-3 rounded-lg bg-accent-orange/15 hover:bg-accent-orange/25 border border-accent-orange/30 text-accent-orange text-xs font-medium transition-colors flex items-center justify-center gap-1.5"
            onClick={() => setModalOpen(true)}
          >
            <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 4.354a4 4 0 110 5.292M15 21H3v-1a6 6 0 0112 0v1zm0 0h6v-1a6 6 0 00-9-5.197M13 7a4 4 0 11-8 0 4 4 0 018 0z" />
            </svg>
            Manage Teams
          </button>
        </div>
      </Card>

      {/* Strategy recommender — shown once a "my team" is marked */}
      <Show when={props.myGroupId() && props.hasTarget}>
        <StrategyCard
          recommendations={props.strategyRecommendations}
          report={props.strategyReport}
          progress={props.strategyProgress}
          maxIterations={props.strategyMaxIterations}
          setMaxIterations={props.setStrategyMaxIterations}
          algorithm={props.strategyAlgorithm}
          setAlgorithm={props.setStrategyAlgorithm}
          onRecompute={props.onRecomputeStrategy}
          myGroupId={props.myGroupId}
        />
      </Show>

      {/* Loading indicator */}
      <Show when={!props.isPageReady() || props.loadingStatus()}>
        <Card title="Loading">
          <div class="flex items-center justify-center gap-3 py-4">
            <div class="w-5 h-5 border-2 border-accent-orange border-t-transparent rounded-full animate-spin" />
            <span class="text-sm text-text-muted">{props.loadingStatus() || 'Preparing...'}</span>
          </div>
        </Card>
      </Show>

      {/* Leaderboard with view toggle */}
      <Show when={props.isPageReady() && (activeLeaderboard().length > 0 || props.leaderboard().length > 0)}>
        <Card
          title={
            props.viewMode() === 'best'
              ? `Leaderboard (${activeLeaderboard().length} teams)`
              : `Leaderboard (${activeLeaderboard().length} players)`
          }
          collapsible
          storageKey="closest_group_leaderboard"
        >
          <div class="space-y-2">
            {/* View toggle */}
            <div class="flex gap-1 p-0.5 bg-bg-tertiary/50 rounded-lg">
              <button
                class={`flex-1 px-2 py-1 text-[11px] font-medium rounded transition-colors ${
                  props.viewMode() === 'best'
                    ? 'bg-accent-green/20 text-accent-green border border-accent-green/30'
                    : 'text-text-muted hover:text-text-primary'
                }`}
                onClick={() => props.setViewMode('best')}
                title="One row per team — each team's best enabled player"
              >
                Best per team
              </button>
              <button
                class={`flex-1 px-2 py-1 text-[11px] font-medium rounded transition-colors ${
                  props.viewMode() === 'grouped'
                    ? 'bg-accent-green/20 text-accent-green border border-accent-green/30'
                    : 'text-text-muted hover:text-text-primary'
                }`}
                onClick={() => props.setViewMode('grouped')}
                title="All players, grouped by team, ranked by team's best"
              >
                Grouped per team
              </button>
              <button
                class={`flex-1 px-2 py-1 text-[11px] font-medium rounded transition-colors ${
                  props.viewMode() === 'all'
                    ? 'bg-accent-green/20 text-accent-green border border-accent-green/30'
                    : 'text-text-muted hover:text-text-primary'
                }`}
                onClick={() => props.setViewMode('all')}
                title="Every enabled player, ranked globally"
              >
                All players
              </button>
            </div>

            <Show
              when={activeLeaderboard().length > 0}
              fallback={
                <div class="text-xs text-text-muted text-center py-4">
                  <Show
                    when={props.viewMode() === 'best'}
                    fallback="No enabled players with data"
                  >
                    No teams to rank yet
                  </Show>
                </div>
              }
            >
              <Leaderboard
                selectedIndex={props.selectedIndex}
                setSelectedIndex={props.setSelectedIndex}
                accentColor="green"
                highlightCount={3}
                heightStorageKey="closest_group_lb"
                totalCount={activeLeaderboard().length}
                visibleCount={pagination.visibleCount()}
                onShowMore={pagination.showMore}
              >
                {/* The three rankings are worked out anew at every change. A row is a team's (the best
                    of each) or a member's (the two lists of everyone), kept by that id. */}
                <Show when={props.viewMode() === 'best'}>
                  <For each={pagination.slice(props.leaderboard())} keyed={(result) => result.group.id}>
                    {(result, index) => (
                      <Show when={best(result())} fallback={<EmptyGroupRow rank={index() + 1} group={result().group} />}>
                        {(found) => (
                          <LeaderboardItemGroup
                            index={index()}
                            group={result().group}
                            member={found().member}
                            point={found().point}
                            distance={result().distanceToTarget}
                            getCachedLocation={props.getCachedLocation}
                            matchedTargetIndex={result().matchedTargetIndex}
                            isMultiTarget={props.isMultiTarget}
                          />
                        )}
                      </Show>
                    )}
                  </For>
                </Show>

                <Show when={props.viewMode() === 'all'}>
                  <For each={pagination.slice(props.allPlayersLeaderboard())} keyed={(result) => result.member.id}>
                    {(result, index) => (
                      <LeaderboardItemGroup
                        index={index()}
                        group={result().group}
                        member={result().member}
                        point={result().closestPoint}
                        distance={result().distanceToTarget}
                        getCachedLocation={props.getCachedLocation}
                        matchedTargetIndex={result().matchedTargetIndex}
                        isMultiTarget={props.isMultiTarget}
                      />
                    )}
                  </For>
                </Show>

                <Show when={props.viewMode() === 'grouped'}>
                  <For each={pagination.slice(props.groupedLeaderboard())} keyed={(result) => result.member.id}>
                    {(result, index) => (
                      <LeaderboardItemGroup
                        index={index()}
                        group={result().group}
                        member={result().member}
                        point={result().closestPoint}
                        distance={result().distanceToTarget}
                        getCachedLocation={props.getCachedLocation}
                        matchedTargetIndex={result().matchedTargetIndex}
                        isMultiTarget={props.isMultiTarget}
                      />
                    )}
                  </For>
                </Show>
              </Leaderboard>
            </Show>
          </div>
        </Card>
      </Show>

      {/* No target set */}
      <Show when={props.validGroupsCount > 0 && !props.hasTarget}>
        <div class="text-xs text-text-muted text-center py-2">
          Set a target to see the leaderboard
        </div>
      </Show>

      {/* No groups loaded */}
      <Show when={groups.length === 0 && props.isPageReady()}>
        <div class="text-xs text-text-muted text-center py-2">
          Click "Manage Teams" to get started
        </div>
      </Show>

      <TeamManagementModal isOpen={modalOpen()} onClose={() => setModalOpen(false)} roster={closest} />
    </>
  );
}

// ============================================================================
// TeamSidebarRow — expandable team card with member toggles in the sidebar
// ============================================================================

function TeamSidebarRow(props: {
  group: ClosestGroup;
  expanded: boolean;
  onToggleExpanded: () => void;
  getMemberScore: (memberId: string) => MemberLeaderboardResult | undefined;
  isMine: boolean;
  onMarkAsMine: () => void;
}) {
  const enabled = () => props.group.members.filter(m => m.enabled).length;
  const totalPoints = () =>
    props.group.members.reduce((sum, m) => sum + m.data.points.length, 0);

  return (
    <div
      class={`rounded border-l-4 bg-bg-tertiary/30 overflow-hidden ${
        props.isMine ? 'ring-1 ring-accent-orange/40' : ''
      }`}
      style={{ 'border-left-color': props.group.color }}
    >
      {/* Header (clickable to expand) */}
      <div
        class="flex items-center gap-2 px-2 py-1.5 cursor-pointer hover:bg-white/5"
        onClick={() => props.onToggleExpanded()}
      >
        <svg
          class={`w-3 h-3 text-text-muted transition-transform flex-shrink-0 ${
            props.expanded ? 'rotate-90' : ''
          }`}
          fill="none"
          stroke="currentColor"
          viewBox="0 0 24 24"
        >
          <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 5l7 7-7 7" />
        </svg>

        <div
          class="w-2.5 h-2.5 rounded-full flex-shrink-0"
          style={{ background: props.group.color }}
        />

        <span class="flex-1 text-xs font-medium text-text-primary truncate">
          {props.group.name}
        </span>

        <button
          class={`p-0.5 rounded transition-colors flex-shrink-0 ${
            props.isMine
              ? 'text-accent-orange hover:text-accent-orange/80'
              : 'text-text-muted/40 hover:text-accent-orange'
          }`}
          onClick={e => {
            e.stopPropagation();
            props.onMarkAsMine();
          }}
          title={props.isMine ? 'This is your team — click to unmark' : 'Mark as your team'}
        >
          <svg class="w-3.5 h-3.5" fill={props.isMine ? 'currentColor' : 'none'} stroke="currentColor" viewBox="0 0 24 24">
            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M11.049 2.927c.3-.921 1.603-.921 1.902 0l1.519 4.674a1 1 0 00.95.69h4.915c.969 0 1.371 1.24.588 1.81l-3.976 2.888a1 1 0 00-.363 1.118l1.518 4.674c.3.922-.755 1.688-1.538 1.118l-3.976-2.888a1 1 0 00-1.176 0l-3.976 2.888c-.783.57-1.838-.197-1.538-1.118l1.518-4.674a1 1 0 00-.363-1.118l-3.976-2.888c-.784-.57-.38-1.81.588-1.81h4.914a1 1 0 00.951-.69l1.519-4.674z" />
          </svg>
        </button>

        <span class="text-[10px] text-text-muted whitespace-nowrap">
          {enabled()}/{props.group.members.length}
          <Show when={totalPoints() > 0}>
            <span> · </span>
            <span class="text-accent-orange">{totalPoints().toLocaleString('en-US')}</span>
          </Show>
        </span>
      </div>

      {/* Expanded: member list with enable toggles */}
      <Show when={props.expanded}>
        <div class="px-2 pb-2 pt-1 border-t border-white/5 space-y-1">
          <Show
            when={props.group.members.length > 0}
            fallback={
              <div class="text-[10px] text-text-muted italic py-1 pl-2">
                No members. Open "Manage Teams" to add.
              </div>
            }
          >
            <For each={props.group.members}>
              {member => (
                <SidebarMemberRow
                  groupId={props.group.id}
                  member={member}
                  score={props.getMemberScore(member.id)}
                />
              )}
            </For>
          </Show>
        </div>
      </Show>
    </div>
  );
}

function SidebarMemberRow(props: {
  groupId: string;
  member: ClosestGroupMember;
  score: MemberLeaderboardResult | undefined;
}) {
  const isDisabled = () => !props.member.enabled;
  const pointCount = () => props.member.data.points.length;
  const hasScore = () => !!props.score;

  return (
    <div
      class={`flex items-center gap-2 px-1.5 py-1 rounded transition-colors ${
        isDisabled()
          ? 'bg-accent-red/5 border border-accent-red/20'
          : 'hover:bg-white/5'
      }`}
    >
      {/* Enable toggle */}
      <button
        class={`flex-shrink-0 w-7 h-3.5 rounded-full transition-colors relative ${
          props.member.enabled ? 'bg-accent-green/60' : 'bg-accent-red/40'
        }`}
        onClick={(e) => {
          e.stopPropagation();
          toggleMemberEnabled(props.groupId, props.member.id);
        }}
        title={props.member.enabled ? 'Click to disable' : 'Click to enable'}
      >
        <div
          class={`absolute top-0.5 w-2.5 h-2.5 rounded-full bg-white transition-all ${
            props.member.enabled ? 'left-3.5' : 'left-0.5'
          }`}
        />
      </button>

      <span
        class={`flex-1 text-[11px] truncate ${
          isDisabled() ? 'line-through text-accent-red/80' : 'text-text-primary'
        }`}
      >
        {props.member.name || <span class="italic text-text-muted">(unnamed)</span>}
      </span>

      <span
        class={`text-[9px] whitespace-nowrap flex items-center gap-1 ${
          isDisabled() ? 'text-accent-red/70' : 'text-text-muted'
        }`}
      >
        <Show when={hasScore()}>
          <span class={isDisabled() ? '' : 'text-accent-green font-medium'}>
            {formatDistance(props.score!.distanceToTarget)}
          </span>
          <span>·</span>
        </Show>
        <span>{pointCount() > 0 ? `${pointCount()} pts` : 'no data'}</span>
      </span>
    </div>
  );
}

// ============================================================================
// StrategyCard — ranked submission recommendations (see docs/group-mode-strategy.md)
// ============================================================================

function StrategyProgressBar(props: { progress: StrategyProgress }) {
  const label = () => {
    const p = props.progress;
    if (p.status === 'precomputing') return 'Preparing data…';
    if (p.status === 'iterating') {
      if (p.step === 0) return 'Starting equilibrium…';
      return `Phase 1 — equilibrium iter ${p.step} / ${p.totalSteps}`;
    }
    if (p.status === 'refining') {
      return `Phase 2 — refining candidate ${p.step} / ${p.totalSteps}`;
    }
    return '';
  };
  // Two phases share the bar: first 10% precompute, next 60% phase 1, last 30% phase 2.
  const pct = () => {
    const p = props.progress;
    if (p.status === 'precomputing') return 10;
    if (p.status === 'iterating') {
      const max = Math.max(1, p.totalSteps);
      return 10 + Math.min(60, (p.step / max) * 60);
    }
    if (p.status === 'refining') {
      const max = Math.max(1, p.totalSteps);
      return 70 + Math.min(30, (p.step / max) * 30);
    }
    return 0;
  };

  return (
    <div class="space-y-1 py-1">
      <div class="flex items-center justify-between text-[10px] text-text-muted">
        <span>{label()}</span>
        <span class="tabular-nums">{Math.round(pct())}%</span>
      </div>
      <div class="h-1 rounded-full bg-bg-tertiary overflow-hidden">
        <div
          class="h-full bg-accent-orange transition-all duration-150"
          style={{ width: `${pct()}%` }}
        />
      </div>
    </div>
  );
}

function StrategyCard(props: {
  recommendations: Accessor<StrategyRecommendation[]>;
  report: Accessor<StrategyReportData | null>;
  progress: Accessor<StrategyProgress>;
  maxIterations: Accessor<number>;
  setMaxIterations: (n: number) => void;
  algorithm: Accessor<StrategyAlgorithm>;
  setAlgorithm: (a: StrategyAlgorithm) => void;
  onRecompute: () => void;
  myGroupId: Accessor<string | null>;
}) {
  const myGroup = () => groups.find(g => g.id === props.myGroupId());
  const top = () => props.recommendations()[0];
  const futureRounds = () => Math.max(0, props.recommendations().length - 1);
  const totalRoundsRemaining = () => props.recommendations().length;
  const [explanationOpen, setExplanationOpen] = createSignal(false);
  const [detailsOpen, setDetailsOpen] = createSignal(false);
  const allGroups = () => groups.map(g => g);

  // Format points compactly: "12" or "8.7"
  const fmtPts = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));

  const isComputing = () => {
    const s = props.progress().status;
    return s === 'precomputing' || s === 'iterating' || s === 'refining';
  };

  return (
    <Card
      title="Suggested Submission"
      collapsible
      storageKey="closest_group_strategy"
      keepMounted
      headerRight={
        <div class="flex items-center gap-2">
          <Show when={isComputing()}>
            <div class="w-3 h-3 border-2 border-accent-orange border-t-transparent rounded-full animate-spin" />
          </Show>
          <Show when={!isComputing() && props.progress().status === 'done' && props.progress().converged && props.recommendations().length > 0}>
            <span
              class="text-[9px] text-accent-green/80 px-1.5 py-0.5 rounded bg-accent-green/10"
              title={`Converged in ${props.progress().iterationsRun} iteration${props.progress().iterationsRun === 1 ? '' : 's'}`}
            >
              ✓ {props.progress().iterationsRun}
            </span>
          </Show>
          <Show when={!isComputing() && props.progress().status === 'done' && !props.progress().converged && props.recommendations().length > 0}>
            <span
              class="text-[9px] text-accent-orange/80 px-1.5 py-0.5 rounded bg-accent-orange/10"
              title={`Did not converge — capped at ${props.progress().iterationsRun} iterations`}
            >
              ~ {props.progress().iterationsRun}
            </span>
          </Show>
          <button
            class="p-1 rounded text-text-muted hover:text-accent-orange hover:bg-white/5 transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
            onClick={(e) => {
              e.stopPropagation();
              props.onRecompute();
            }}
            disabled={isComputing()}
            title="Recalculate"
          >
            <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
            </svg>
          </button>
          <Show when={myGroup()}>
            <div class="flex items-center gap-1.5 text-[10px]">
              <div
                class="w-2 h-2 rounded-full"
                style={{ background: myGroup()!.color }}
              />
              <span class="text-text-muted truncate max-w-24">{myGroup()!.name}</span>
            </div>
          </Show>
        </div>
      }
    >
      {/* Progress bar — visible only while computing */}
      <Show when={isComputing()}>
        <StrategyProgressBar progress={props.progress()} />
      </Show>

      {/* Error state */}
      <Show when={props.progress().status === 'error'}>
        <div class="text-xs text-accent-red py-2">
          Strategy compute failed: {props.progress().error}
        </div>
      </Show>
      <Show
        when={props.recommendations().length > 0}
        fallback={
          <div class="text-xs text-text-muted py-2">
            No eligible members on your team yet — enable some with data, or set a target.
          </div>
        }
      >
        <div class="space-y-2">
          {/* Headline recommendation */}
          <Show when={top()}>
            <div class="p-2 rounded border border-accent-green/30 bg-accent-green/5">
              <div class="text-[10px] text-text-muted uppercase tracking-wide mb-0.5">
                Submit next
              </div>
              <div class="flex items-baseline gap-2">
                <span class="text-sm font-semibold text-accent-green truncate">
                  {top()!.memberName || '(unnamed)'}
                </span>
                <span class="text-[10px] text-text-muted">
                  {fmtPts(top()!.currentPoints)} pts now ·
                  {' '}{fmtPts(top()!.totalExpectedPoints)} expected total
                </span>
              </div>
            </div>
          </Show>

          {/* Column header */}
          <div class="flex items-center gap-2 px-2 text-[9px] text-text-muted/70 uppercase tracking-wide">
            <span class="w-4" />
            <span class="flex-1" />
            <span class="text-right tabular-nums w-12">this seed</span>
            <span class="text-right tabular-nums w-12">
              <Show when={futureRounds() > 0} fallback="·">
                avg/future
              </Show>
            </span>
            <span class="text-right tabular-nums w-12 text-accent-green">total</span>
          </div>

          {/* Full ranked list */}
          <div class="space-y-0.5">
            {/* A row is a member's, kept by the member's id: every run of the strategy answers with new rows. */}
            <For each={props.recommendations()} keyed={rec => rec.memberId}>
              {rec => (
                <div
                  class={`flex items-center gap-2 px-2 py-1 rounded text-[11px] ${
                    rec().rank === 1 ? 'bg-accent-green/10' : 'hover:bg-white/5'
                  }`}
                  title={`Submit ${rec().memberName}: ${fmtPts(rec().currentPoints)} pts this round + ${fmtPts(rec().expectedFuturePointsPerRound)} pts/round on average across ${futureRounds()} future round${futureRounds() === 1 ? '' : 's'} = ${fmtPts(rec().totalExpectedPoints)} total expected pts`}
                >
                  <span
                    class={`w-4 text-center font-semibold flex-shrink-0 ${
                      rec().rank === 1 ? 'text-accent-green' : 'text-text-muted'
                    }`}
                  >
                    {rec().rank}
                  </span>
                  <span class="flex-1 truncate text-text-primary">
                    {rec().memberName || <span class="italic text-text-muted">(unnamed)</span>}
                  </span>
                  <span class="text-[10px] text-text-secondary font-mono tabular-nums text-right w-12">
                    {fmtPts(rec().currentPoints)}
                  </span>
                  <span class="text-[10px] text-text-muted font-mono tabular-nums text-right w-12">
                    <Show when={futureRounds() > 0} fallback={<span class="text-text-muted/40">—</span>}>
                      {fmtPts(rec().expectedFuturePointsPerRound)}
                    </Show>
                  </span>
                  <span class={`text-[11px] font-mono tabular-nums text-right w-12 font-semibold ${rec().rank === 1 ? 'text-accent-green' : 'text-text-secondary'}`}>
                    {fmtPts(rec().totalExpectedPoints)}
                  </span>
                </div>
              )}
            </For>
          </div>

          {/* Settings + footnote */}
          <div class="pt-1 border-t border-white/5 space-y-1.5">
            <div class="flex items-center justify-between text-[10px]">
              <label class="flex items-center gap-1.5 text-text-muted">
                <span>Algorithm</span>
                <select
                  value={props.algorithm()}
                  onChange={e => {
                    const v = e.currentTarget.value;
                    if (v === 'deep' || v === 'monteCarlo') props.setAlgorithm(v);
                  }}
                  class="px-1.5 py-0.5 text-[10px] bg-bg-primary border border-white/10 rounded focus:outline-none focus:border-accent-orange/50"
                  title="deep = depth-4 fictitious play with softmax-weighted opponent picks (default, strategic). monteCarlo = full-game playthrough simulation with greedy opponents (simpler, sanity check)."
                >
                  <option value="deep">deep</option>
                  <option value="monteCarlo">monte carlo</option>
                </select>
              </label>
              <Show when={props.algorithm() === 'deep'}>
                <label class="flex items-center gap-1.5 text-text-muted">
                  <span>Max iter</span>
                  <input
                    type="number"
                    min="1"
                    max="50"
                    step="1"
                    value={props.maxIterations()}
                    onChange={e => {
                      const n = parseInt(e.currentTarget.value, 10);
                      if (Number.isFinite(n)) props.setMaxIterations(n);
                    }}
                    class="w-12 px-1.5 py-0.5 text-[10px] tabular-nums bg-bg-primary border border-white/10 rounded focus:outline-none focus:border-accent-orange/50"
                    title="Cap on fictitious-play iterations. Higher = more accurate when convergence is slow, but slower."
                  />
                </label>
              </Show>
            </div>
            <Show when={props.algorithm() === 'deep'}>
              <div class="text-[9px] text-text-muted/60 italic text-right">
                <Show when={props.progress().status === 'done'}>
                  ran {props.progress().iterationsRun} iter
                </Show>
              </div>
            </Show>

            <div class="text-[9px] text-text-muted/70 italic leading-snug">
              <Show
                when={futureRounds() > 0}
                fallback={`Last round: pick whoever scores the most points. Points = (teams + 1 − rank).`}
              >
                Expected points across the remaining {totalRoundsRemaining()} rounds, computed via 4-round
                fictitious-play lookahead with shared random samples.
              </Show>
            </div>

            <button
              class="w-full text-left text-[10px] text-accent-orange/80 hover:text-accent-orange transition-colors flex items-center gap-1 group"
              onClick={() => setExplanationOpen(true)}
            >
              <svg class="w-3 h-3 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
              </svg>
              <span class="underline decoration-dotted underline-offset-2">How does this suggestion work?</span>
              <span class="opacity-0 group-hover:opacity-100 transition-opacity">→</span>
            </button>

            <button
              class="w-full text-left text-[10px] text-accent-orange/80 hover:text-accent-orange transition-colors flex items-center gap-1 group"
              onClick={() => setDetailsOpen(true)}
            >
              <svg class="w-3 h-3 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 17v-2m3 2v-4m3 4v-6m2 10H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
              </svg>
              <span class="underline decoration-dotted underline-offset-2">Show simulation details</span>
              <span class="opacity-0 group-hover:opacity-100 transition-opacity">→</span>
            </button>
          </div>
        </div>
      </Show>

      <StrategyExplanationModal isOpen={explanationOpen()} onClose={() => setExplanationOpen(false)} />
      <StrategyDetailsModal
        isOpen={detailsOpen()}
        onClose={() => setDetailsOpen(false)}
        report={props.report}
        recommendations={props.recommendations}
        groups={allGroups}
      />
    </Card>
  );
}

/** A team's best point and whose it is, or null for a team with no point to rank. */
const best = (result: GroupLeaderboardResult) =>
  result.closestPoint && result.bestMember ? { member: result.bestMember, point: result.closestPoint } : null;

function EmptyGroupRow(props: { rank: number; group: { name: string; color: string } }) {
  return (
    <div
      class="flex items-center gap-2 px-3 py-2 rounded border-l-4 bg-bg-tertiary/20 opacity-60"
      style={{ 'border-left-color': props.group.color }}
    >
      <div class="w-6 h-6 rounded-full bg-white/5 text-text-muted text-xs font-semibold flex items-center justify-center">
        {props.rank}
      </div>
      <div
        class="w-2.5 h-2.5 rounded-full flex-shrink-0"
        style={{ background: props.group.color }}
      />
      <span class="flex-1 text-xs font-medium text-text-primary truncate">
        {props.group.name}
      </span>
      <span class="text-[10px] text-text-muted italic">no enabled members</span>
    </div>
  );
}
