import { type Accessor, createEffect, For, type Setter, Show } from 'solid-js';
import { Card } from '@tpg-kit/ui';
import { ExportButtons } from '@tpg-kit/ui';
import { DataSourcePicker } from '@tpg-kit/widgets';
import { PolygonFilter } from '@tpg-kit/widgets';
import { Leaderboard, LeaderboardItemPoint, useShowMore } from '@tpg-kit/widgets';
import { copyToClipboard } from '@tpg-kit/browser';
import { closestSingleDiscord, closestSingleTSV } from '@tpg-kit/format';
import { downloadTSV } from '@tpg-kit/browser';
import { distanceFormat } from '@tpg-kit/shell/settings';
import * as polygonFilter from '../stores/polygon-filter';
import type { Coordinate, Point, PlayerData, ClosestPointResult } from '@tpg-kit/geo';

export interface SingleModeProps {
  player: Accessor<PlayerData | null>;
  onPlayerData: (points: Point[], source: 'user' | 'csv' | 'community', name: string, discordId?: string) => void;
  target: Accessor<Coordinate | null>;
  results: Accessor<ClosestPointResult[]>;
  selectedIndex: Accessor<number | null>;
  setSelectedIndex: Setter<number | null>;
  getCachedLocation: (coord: Coordinate) => string | undefined;
  isPageReady: Accessor<boolean>;
  loadingStatus: Accessor<string>;
  /** Whether multiple targets are active */
  isMultiTarget?: boolean;
  /** Callback when the visible count in the leaderboard changes */
  onVisibleCountChange?: (count: number) => void;
  /** A user requested by an import deep link, for the picker to load + display. */
  userRequest?: { id: string; name: string } | null;
  onUserRequestConsumed?: () => void;
}

export function SingleMode(props: SingleModeProps) {
  const pagination = useShowMore(() => props.results().length, 20);

  // Notify parent when visible count changes
  createEffect(
    () => pagination.visibleCount(),
    (count) => {
      props.onVisibleCountChange?.(count);
    },
  );

  return (
    <>
      {/* Dataset */}
      <Card title="Dataset" collapsible storageKey="closest_single_dataset" keepMounted>
        <DataSourcePicker
          storageKey="closest_single_player_source"
          userRequest={props.userRequest}
          onUserRequestConsumed={props.onUserRequestConsumed}
          onDataLoaded={(points, source, name, discordId) => {
            props.onPlayerData(points, source, name, discordId);
          }}
        />
        <PolygonFilter storageKey="closest_single_polygon_filter" filter={polygonFilter} />
      </Card>

      {/* Loading indicator */}
      <Show when={!props.isPageReady() || props.loadingStatus()}>
        <Card title="Loading">
          <div class="flex items-center justify-center gap-3 py-4">
            <div class="w-5 h-5 border-2 border-accent-orange border-t-transparent rounded-full animate-spin" />
            <span class="text-sm text-text-muted">{props.loadingStatus() || 'Preparing...'}</span>
          </div>
        </Card>
      </Show>

      {/* Results List */}
      <Show when={props.isPageReady() && props.results().length > 0}>
        <Card
          title={`Closest Points`}
          collapsible
          storageKey="closest_single_results"
          headerRight={
            <ExportButtons
              onCopy={() => copyToClipboard(closestSingleDiscord(pagination.slice(props.results()), props.getCachedLocation, distanceFormat()))}
              onDownload={() =>
                downloadTSV(closestSingleTSV(pagination.slice(props.results()), props.getCachedLocation, distanceFormat()), 'closest-points.tsv')
              }
            />
          }
        >
          <Leaderboard
            selectedIndex={props.selectedIndex}
            setSelectedIndex={props.setSelectedIndex}
            accentColor="green"
            highlightCount={5}
            heightStorageKey="closest_single_lb"
            totalCount={props.results().length}
            visibleCount={pagination.visibleCount()}
            onShowMore={pagination.showMore}
          >
            {/* A row is a place in the ranking (its badge, its highlight and the selection go by its
                number), and the results are worked out anew at every change: kept by position, a row
                stays and shows whichever point holds its place. */}
            <For each={pagination.slice(props.results())} keyed={false}>
              {(result, index) => (
                <LeaderboardItemPoint
                  index={index}
                  point={result().point}
                  distance={result().distanceToTarget}
                  getCachedLocation={props.getCachedLocation}
                  matchedTargetIndex={result().matchedTargetIndex}
                  isMultiTarget={props.isMultiTarget}
                />
              )}
            </For>
          </Leaderboard>
        </Card>
      </Show>

      {/* No target set message */}
      <Show when={props.player() && props.player()!.points.length > 0 && !props.target()}>
        <div class="text-xs text-text-muted text-center py-2">Set a target to see distances</div>
      </Show>

      {/* No player loaded message */}
      <Show when={!props.player() && props.isPageReady()}>
        <div class="text-xs text-text-muted text-center py-2">Load a player to get started</div>
      </Show>
    </>
  );
}
