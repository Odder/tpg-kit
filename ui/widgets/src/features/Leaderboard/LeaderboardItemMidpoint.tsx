import { Show } from 'solid-js';
import { useLeaderboard } from './LeaderboardContext';
import { ItemContainer, RankBadge, ExpandedSection, PointDetailRow, ScoreDisplay, getCompactDisplay } from './shared';
import { FlagText } from '@tpg-kit/ui';
import { useServices } from '../../services';
import type { Coordinate, Point } from '@tpg-kit/geo';

export interface LeaderboardItemMidpointProps {
  index: number;
  pointA: Point;
  pointB: Point;
  midpoint: Point;
  /** Distance to target (optional - only shown when target is set) */
  distance?: number;
  /** Distance between A and B */
  distanceAB: number;
  getCachedLocation: (coord: Coordinate) => string | undefined;
  /** Optional entity (team) - when provided, shows name and uses entity color */
  entity?: {
    name: string;
    color: string;
  };
  /** Which target this result matched to (0-indexed) */
  matchedTargetIndex?: number;
  /** Whether multiple targets are active (shows T1/T2 badge) */
  isMultiTarget?: boolean;
}

/**
 * Leaderboard item for a midpoint derived from two source points.
 *
 * Compact: [Rank] [Entity Name?] [Midpoint Location] [Distance]
 *          [A dot] A location → [B dot] B location
 * Expanded: Full details for A, B, and Midpoint with coordinates
 *
 * When entity is provided (e.g., a team), shows their name and uses their color.
 * When entity is not provided, uses the accent color from context.
 */
export function LeaderboardItemMidpoint(props: LeaderboardItemMidpointProps) {
  const ctx = useLeaderboard();
  const { formatDistance } = useServices().settings;

  const isSelected = () => ctx.selectedIndex() === props.index;
  const isHighlighted = () => props.index < ctx.highlightCount;
  const hasEntity = () => !!props.entity;

  const locationA = () => props.getCachedLocation(props.pointA);
  const locationB = () => props.getCachedLocation(props.pointB);
  const locationMidpoint = () => props.getCachedLocation(props.midpoint);

  const shortA = () => getCompactDisplay(locationA(), props.pointA.description, props.pointA.lat, props.pointA.lng);
  const shortB = () => getCompactDisplay(locationB(), props.pointB.description, props.pointB.lat, props.pointB.lng);
  const shortMidpoint = () => getCompactDisplay(locationMidpoint(), props.midpoint.description, props.midpoint.lat, props.midpoint.lng);

  return (
    <ItemContainer
      isSelected={isSelected()}
      isHighlighted={isHighlighted()}
      accentColor={ctx.accentColor}
      entityColor={props.entity?.color}
      onClick={() => ctx.select(isSelected() ? null : props.index)}
    >
      {/* Compact header */}
      <div class="flex items-center gap-2">
        <RankBadge
          rank={props.index + 1}
          entityColor={props.entity?.color}
          isSelected={isSelected()}
          isHighlighted={isHighlighted()}
          accentColor={ctx.accentColor}
        />

        {/* Entity name (when provided) */}
        <Show when={hasEntity()}>
          <span class="font-medium text-text-primary truncate max-w-20">{props.entity!.name}</span>
        </Show>

        {/* Midpoint location */}
        <span class={`flex-1 truncate ${hasEntity() ? 'text-[10px] text-text-muted' : 'text-[11px] text-text-secondary'}`}>
          <FlagText text={shortMidpoint()} />
        </span>

        {/* Target match badge */}
        <Show when={props.isMultiTarget && props.matchedTargetIndex !== undefined}>
          <span class="text-[10px] font-mono font-medium px-1.5 py-0.5 rounded bg-accent-red/15 text-accent-red">T{props.matchedTargetIndex! + 1}</span>
        </Show>

        {/* Distance to target */}
        <Show when={props.distance !== undefined}>
          <ScoreDisplay value={formatDistance(props.distance!)} isHighlighted={isSelected() || isHighlighted()} accentColor={ctx.accentColor} />
        </Show>
      </div>

      {/* A→B route preview */}
      <div class={`flex items-center gap-1 mt-0.5 text-[10px] text-text-muted truncate ${hasEntity() ? 'pl-5' : 'pl-6'}`}>
        <span class="text-accent-blue">●</span>
        <span class="truncate max-w-[40%]">
          <FlagText text={shortA()} />
        </span>
        <span class="text-text-muted/50">→</span>
        <span class="text-accent-purple">●</span>
        <span class="truncate max-w-[40%]">
          <FlagText text={shortB()} />
        </span>
      </div>

      {/* Expanded details */}
      <Show when={isSelected()}>
        <ExpandedSection>
          {/* Point A */}
          <PointDetailRow
            description={props.pointA.description}
            location={locationA() || props.pointA.location}
            lat={props.pointA.lat}
            lng={props.pointA.lng}
            dotColor="rgb(var(--tpg-accent-blue))"
          />

          {/* Point B */}
          <PointDetailRow
            description={props.pointB.description}
            location={locationB() || props.pointB.location}
            lat={props.pointB.lat}
            lng={props.pointB.lng}
            dotColor="rgb(var(--tpg-accent-purple))"
          />

          {/* Midpoint */}
          <PointDetailRow
            label="Midpoint"
            location={locationMidpoint() || props.midpoint.location}
            lat={props.midpoint.lat}
            lng={props.midpoint.lng}
            dotColor="rgb(var(--tpg-accent-green))"
          />

          {/* Distance apart */}
          <div class="text-text-muted pl-3">{formatDistance(props.distanceAB)} apart</div>
        </ExpandedSection>
      </Show>
    </ItemContainer>
  );
}
