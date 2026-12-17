import { type Accessor, For, type Setter, Show } from 'solid-js';
import { Card } from '@tpg-kit/ui';
import { formatDistance } from '@tpg-kit/shell/settings';
import type { CityDataset, CityPair } from '../../cities';

export interface CitiesModeProps {
  cityDataset: Accessor<CityDataset>;
  setCityDataset: Setter<CityDataset>;
  cityCount: Accessor<number>;
  pairCount: Accessor<number>;
  showAllCities: Accessor<boolean>;
  setShowAllCities: Setter<boolean>;
  isLoadingCities: Accessor<boolean>;
  cityResults: Accessor<CityPair[]>;
  selectedCityIndex: Accessor<number>;
  setSelectedCityIndex: Setter<number>;
  hasTarget: boolean;
}

export function CitiesMode(props: CitiesModeProps) {
  return (
    <>
      {/* Dataset Selector */}
      <Card title="City Dataset">
        <div class="flex gap-1 p-1 bg-bg-tertiary rounded-lg">
          <button
            class={`flex-1 px-3 py-1.5 text-xs rounded-md transition-all ${
              props.cityDataset() === 'top200' ? 'bg-accent-green text-white' : 'text-text-secondary hover:text-text-primary hover:bg-white/5'
            }`}
            onClick={() => props.setCityDataset('top200')}
          >
            Top 200
          </button>
          <button
            class={`flex-1 px-3 py-1.5 text-xs rounded-md transition-all ${
              props.cityDataset() === 'full' ? 'bg-accent-green text-white' : 'text-text-secondary hover:text-text-primary hover:bg-white/5'
            }`}
            onClick={() => props.setCityDataset('full')}
          >
            Full (1000+)
          </button>
        </div>

        {/* Stats */}
        <div class="mt-3 flex items-center justify-between text-xs text-text-muted">
          <span>{props.cityCount().toLocaleString('en-US')} cities</span>
          <span>{props.pairCount().toLocaleString('en-US')} pairs</span>
        </div>

        {/* Show cities toggle */}
        <label class="mt-3 flex items-center gap-2 cursor-pointer text-xs">
          <input
            type="checkbox"
            checked={props.showAllCities()}
            onChange={(e) => props.setShowAllCities(e.target.checked)}
            class="w-3.5 h-3.5 rounded border-white/20 bg-bg-tertiary text-accent-blue"
          />
          <span class="text-text-secondary">Show all cities on map</span>
        </label>
      </Card>

      {/* Loading state */}
      <Show when={props.isLoadingCities()}>
        <div class="text-sm text-text-muted text-center py-4">Searching...</div>
      </Show>

      {/* Results */}
      <Show when={!props.isLoadingCities() && props.cityResults().length > 0}>
        <Card title="Best City Pairs">
          <div class="space-y-1 max-h-72 overflow-y-auto">
            {/* A row is a place among the best pairs (its number and the selection go by position): kept
                by position, it stays and shows whichever pair holds its place after a new search. */}
            <For each={props.cityResults().slice(0, 20)} keyed={false}>
              {(pair, index) => (
                <div
                  class={`p-2 rounded-lg text-xs cursor-pointer transition-colors
                    ${
                      props.selectedCityIndex() === index
                        ? 'bg-accent-green/30 border-2 border-accent-green/60 ring-1 ring-accent-green/30'
                        : index < 5
                          ? 'bg-accent-green/10 hover:bg-accent-green/15 border border-transparent'
                          : 'bg-bg-tertiary/50 hover:bg-bg-tertiary border border-transparent'
                    }`}
                  onClick={() => props.setSelectedCityIndex(index)}
                >
                  <div class="flex justify-between items-start mb-1">
                    <span class="text-text-muted">#{index + 1}</span>
                    <span class={`font-medium ${index < 5 || props.selectedCityIndex() === index ? 'text-accent-green' : 'text-text-primary'}`}>
                      {formatDistance(pair().distanceToTarget)}
                    </span>
                  </div>
                  <div class="space-y-0.5">
                    <div class={`flex items-center gap-1.5 ${props.selectedCityIndex() === index ? 'text-accent-blue' : 'text-text-secondary'}`}>
                      <div class="w-1.5 h-1.5 rounded-full bg-accent-blue flex-shrink-0" />
                      <span class="truncate">{pair().cityA.n}</span>
                    </div>
                    <div class={`flex items-center gap-1.5 ${props.selectedCityIndex() === index ? 'text-accent-purple' : 'text-text-secondary'}`}>
                      <div class="w-1.5 h-1.5 rounded-full bg-accent-purple flex-shrink-0" />
                      <span class="truncate">{pair().cityB.n}</span>
                    </div>
                    <div class="flex items-center gap-1.5 text-accent-green">
                      <div class="w-1.5 h-1.5 rounded-full bg-accent-green flex-shrink-0" />
                      <span class="font-mono text-[10px]">
                        {pair().midpoint.lat.toFixed(4)}, {pair().midpoint.lng.toFixed(4)}
                      </span>
                    </div>
                    <div class="text-text-muted text-[10px]">A↔B: {formatDistance(pair().distanceAB)}</div>
                  </div>
                </div>
              )}
            </For>
          </div>
        </Card>
      </Show>

      {/* No target set */}
      <Show when={!props.hasTarget && !props.isLoadingCities()}>
        <div class="text-xs text-text-muted text-center py-4">Set a target to find the best city pairs</div>
      </Show>

      {/* No results */}
      <Show when={props.hasTarget && !props.isLoadingCities() && props.cityResults().length === 0}>
        <div class="text-xs text-text-muted text-center py-4">No city pairs found near this target</div>
      </Show>
    </>
  );
}
