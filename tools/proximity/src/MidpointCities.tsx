import { createSignal, createEffect, createMemo, onMount } from 'solid-js';
import { TargetCard } from '@tpg-kit/widgets';
import { CollapsibleSidebar } from '@tpg-kit/ui';
import { usePageTitle } from '@tpg-kit/solid';
import { installedSite } from '@tpg-kit/shell';
import { CitiesMode, CitiesMap } from './midpoint/cities';
import { parseCoordinate, formatCoordinate } from '@tpg-kit/geo';
import { loadCityData, findBestCityPairs, getCities, getCityCount, type CityDataset, type CityPair } from './cities';
import type { Coordinate } from '@tpg-kit/geo';

const CITIES_TARGET_KEY = 'tpg_cities_target';

export function MidpointCities() {
  usePageTitle('Midpoint · Cities', installedSite().name);
  // Target state (separate from analysis page)
  const [targetInput, setTargetInput] = createSignal('');
  const [target, setTarget] = createSignal<Coordinate | null>(null);

  // Cities state
  const [cityDataset, setCityDataset] = createSignal<CityDataset>('top200');
  const [cityResults, setCityResults] = createSignal<CityPair[]>([]);
  const [selectedCityIndex, setSelectedCityIndex] = createSignal(0);
  const [isLoadingCities, setIsLoadingCities] = createSignal(false);
  const [cityCount, setCityCount] = createSignal(0);
  const [showAllCities, setShowAllCities] = createSignal(false);

  // Click mode for setting target
  const [clickMode, setClickMode] = createSignal<'target' | null>(null);

  // Cities for map display
  const cities = createMemo(() => getCities(cityDataset()));

  // Selected city pair
  const selectedCityPair = createMemo(() => {
    const results = cityResults();
    const idx = selectedCityIndex();
    if (results.length === 0) return null;
    return results[Math.min(idx, results.length - 1)];
  });

  // Pair count (n choose 2)
  const pairCount = createMemo(() => {
    const n = cityCount();
    return (n * (n - 1)) / 2;
  });

  // Load city data when dataset changes
  createEffect(async () => {
    const dataset = cityDataset();

    setIsLoadingCities(true);
    await loadCityData(dataset);
    setCityCount(getCityCount(dataset));
    setIsLoadingCities(false);

    // Re-search if target is set
    const t = target();
    if (t) {
      searchCities(t, dataset);
    }
  });

  // Search cities when target changes
  createEffect(() => {
    const t = target();
    if (!t) return;
    searchCities(t, cityDataset());
  });

  async function searchCities(t: Coordinate, dataset: CityDataset) {
    setIsLoadingCities(true);
    const pairs = await findBestCityPairs(t, dataset, 50);
    setCityResults(pairs);
    setSelectedCityIndex(0);
    setIsLoadingCities(false);
  }

  // Restore saved target on mount
  onMount(() => {
    try {
      const saved = localStorage.getItem(CITIES_TARGET_KEY);
      if (saved) {
        setTargetInput(saved);
        const coord = parseCoordinate(saved);
        if (coord) setTarget(coord);
      }
    } catch {}
  });

  function handleTargetChange(value: string) {
    setTargetInput(value);
    const coord = parseCoordinate(value);
    setTarget(coord);
    try {
      localStorage.setItem(CITIES_TARGET_KEY, value);
    } catch {}
  }

  function handleSetTarget(coord: Coordinate) {
    const coordStr = formatCoordinate(coord.lat, coord.lng, 6);
    setTarget(coord);
    setTargetInput(coordStr);
    try {
      localStorage.setItem(CITIES_TARGET_KEY, coordStr);
    } catch {}
  }

  function handleMapClick(coord: Coordinate) {
    if (clickMode() === 'target') {
      handleSetTarget(coord);
      setClickMode(null);
    }
  }

  return (
    <div class="h-full flex">
      {/* Control Panel */}
      <CollapsibleSidebar storageKey="cities">
        <div class="px-4 py-3 space-y-2">
          {/* Target Input */}
          <TargetCard
            value={targetInput}
            onInput={handleTargetChange}
            isPickMode={clickMode() === 'target'}
            onPickModeToggle={() => setClickMode((prev) => (prev === 'target' ? null : 'target'))}
            storageKey="cities_target"
          />

          <CitiesMode
            cityDataset={cityDataset}
            setCityDataset={setCityDataset}
            cityCount={cityCount}
            pairCount={pairCount}
            showAllCities={showAllCities}
            setShowAllCities={setShowAllCities}
            isLoadingCities={isLoadingCities}
            cityResults={cityResults}
            selectedCityIndex={selectedCityIndex}
            setSelectedCityIndex={setSelectedCityIndex}
            hasTarget={!!target()}
          />
        </div>
      </CollapsibleSidebar>

      {/* Map */}
      <CitiesMap
        target={target}
        onMapClick={handleMapClick}
        onSetTarget={handleSetTarget}
        cities={cities}
        showAllCities={showAllCities}
        selectedCityPair={selectedCityPair}
      />
    </div>
  );
}

export default MidpointCities;
