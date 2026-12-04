import { Show } from 'solid-js';
import { useLeaderboard } from './LeaderboardContext';
import { ItemContainer, RankBadge, ExpandedSection, PointDetailRow, ScoreDisplay, getCompactDisplay } from './shared';
import { FlagText } from '@tpg-kit/ui';
import { useServices } from '../../services';
import type { Coordinate, Point } from '@tpg-kit/geo';

export interface LeaderboardItemPointProps {
  index: number;
  point: Point;
  distance: number;
  getCachedLocation: (coord: Coordinate) => string | undefined;
  /** Optional entity (player) - when provided, shows name and uses entity color */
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
 * Leaderboard item for a single point result.
 *
 * Compact: [Rank] [Entity Name?] [Location] [Distance]
 * Expanded: Description, Location, Coordinates
 *
 * When entity is provided (e.g., a player), shows their name and uses their color.
 * When entity is not provided, uses the accent color from context.
 */
export function LeaderboardItemPoint(props: LeaderboardItemPointProps) {
  const ctx = useLeaderboard();
  const { formatDistance } = useServices().settings;

  const isSelected = () => ctx.selectedIndex() === props.index;
  const isHighlighted = () => props.index < ctx.highlightCount;
  const hasEntity = () => !!props.entity;

  const location = () => props.getCachedLocation(props.point);
  const compactDisplay = () => getCompactDisplay(location(), props.point.description, props.point.lat, props.point.lng);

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

        {/* Location/description */}
        <span class={`flex-1 truncate ${hasEntity() ? 'text-[10px] text-text-muted' : 'text-[11px] text-text-secondary'}`}>
          <FlagText text={compactDisplay()} />
        </span>

        {/* Target match badge */}
        <Show when={props.isMultiTarget && props.matchedTargetIndex !== undefined}>
          <span class="text-[10px] font-mono font-medium px-1.5 py-0.5 rounded bg-accent-red/15 text-accent-red">T{props.matchedTargetIndex! + 1}</span>
        </Show>

        {/* Distance */}
        <ScoreDisplay value={formatDistance(props.distance)} isHighlighted={isSelected() || isHighlighted()} accentColor={ctx.accentColor} />
      </div>

      {/* Expanded details */}
      <Show when={isSelected()}>
        <ExpandedSection>
          <div class={hasEntity() ? 'pl-5' : ''}>
            <PointDetailRow
              description={props.point.description}
              location={location()}
              lat={props.point.lat}
              lng={props.point.lng}
              dotColor={props.entity?.color || 'rgb(var(--tpg-text-secondary))'}
            />
          </div>
        </ExpandedSection>
      </Show>
    </ItemContainer>
  );
}
