import { Show } from 'solid-js';
import { useLeaderboard } from './LeaderboardContext';
import { ItemContainer, RankBadge, ExpandedSection, PointDetailRow, ScoreDisplay, getCompactDisplay } from './shared';
import { FlagText } from '@tpg-kit/ui';
import { useServices } from '../../services';
import type { Coordinate, Point, ClosestGroup, ClosestGroupMember } from '@tpg-kit/geo';

export interface LeaderboardItemGroupProps {
  index: number;
  group: ClosestGroup;
  member: ClosestGroupMember;
  point: Point;
  distance: number;
  getCachedLocation: (coord: Coordinate) => string | undefined;
  /** Which target this result matched (0-indexed) */
  matchedTargetIndex?: number;
  /** Whether multiple targets are active (shows T1/T2 badge) */
  isMultiTarget?: boolean;
}

/**
 * Leaderboard item for a group-mode result.
 *
 * Compact: [rank dot] [short member name] [location] [distance]
 * Expanded: full member name + team name, then full point details.
 */
export function LeaderboardItemGroup(props: LeaderboardItemGroupProps) {
  const ctx = useLeaderboard();
  const { formatDistance } = useServices().settings;

  const isSelected = () => ctx.selectedIndex() === props.index;
  const isHighlighted = () => props.index < ctx.highlightCount;

  const location = () => props.getCachedLocation(props.point);
  const compactDisplay = () => getCompactDisplay(location(), props.point.description, props.point.lat, props.point.lng);

  return (
    <ItemContainer
      isSelected={isSelected()}
      isHighlighted={isHighlighted()}
      accentColor={ctx.accentColor}
      entityColor={props.group.color}
      onClick={() => ctx.select(isSelected() ? null : props.index)}
    >
      {/* Compact header */}
      <div class="flex items-center gap-2">
        <RankBadge
          rank={props.index + 1}
          entityColor={props.group.color}
          isSelected={isSelected()}
          isHighlighted={isHighlighted()}
          accentColor={ctx.accentColor}
        />

        {/* Member name (truncated) */}
        <span class="font-medium text-text-primary truncate max-w-20">{props.member.name || <span class="italic text-text-muted">(unnamed)</span>}</span>

        {/* Location/description */}
        <span class="flex-1 truncate text-[10px] text-text-muted">
          <FlagText text={compactDisplay()} />
        </span>

        {/* Target match badge */}
        <Show when={props.isMultiTarget && props.matchedTargetIndex !== undefined}>
          <span class="text-[10px] font-mono font-medium px-1.5 py-0.5 rounded bg-accent-red/15 text-accent-red">T{props.matchedTargetIndex! + 1}</span>
        </Show>

        {/* Distance */}
        <ScoreDisplay value={formatDistance(props.distance)} isHighlighted={isSelected() || isHighlighted()} accentColor={ctx.accentColor} />
      </div>

      {/* Expanded: full member name + team name, then point details */}
      <Show when={isSelected()}>
        <ExpandedSection>
          <div class="pl-5 space-y-1">
            {/* Full member name + team name */}
            <div class="flex items-center gap-1.5 min-w-0">
              <span style={{ color: props.group.color }}>●</span>
              <span class="text-text-primary font-medium truncate">{props.member.name || <span class="italic text-text-muted">(unnamed)</span>}</span>
              <span class="text-text-muted flex-shrink-0">·</span>
              <span class="text-text-muted truncate">{props.group.name}</span>
            </div>

            {/* Point details (coord / location / description) */}
            <PointDetailRow
              description={props.point.description}
              location={location()}
              lat={props.point.lat}
              lng={props.point.lng}
              dotColor={props.group.color}
            />
          </div>
        </ExpandedSection>
      </Show>
    </ItemContainer>
  );
}
