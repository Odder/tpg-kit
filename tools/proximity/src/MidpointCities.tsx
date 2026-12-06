import { createDeferred, createMemo, createSignal, onSettled } from 'solid-js';
import { TargetCard } from '@tpg-kit/widgets';
import { CollapsibleSidebar } from '@tpg-kit/ui';
import { usePageTitle } from '@tpg-kit/solid';
import { installedSite } from '@tpg-kit/shell';
import { CitiesMode, CitiesMap } from './midpoint/cities';
import { parseCoordinate, formatCoordinate } from '@tpg-kit/geo';
import { loadCityData, findBestCityPairs, getCities, getCityCount, type CityDataset, type CityPair } from './cities';
import type { Coordinate } from '@tpg-kit/geo';

const CITIES_TARGET_KEY = 'tpg_cities_target';

/** A dataset's size, with the dataset it was counted for (null: none yet). */
interface CityData {
  dataset: CityDataset | null;
  count: number;
}
/** A search's pairs, with the target and the dataset it answers (null: none yet). */
interface CitySearch {
  target: Coordinate | null;
  dataset: CityDataset | null;
  pairs: CityPair[];
}
const NO_DATA: CityData = { dataset: null, count: 0 };
const NO_SEARCH: CitySearch = { target: null, dataset: null, pairs: [] };

export function MidpointCities() {
  usePageTitle('Midpoint · Cities', installedSite().name);
  // Target state (separate from analysis page)
  const [targetInput, setTargetInput] = createSignal('');
  const [target, setTarget] = createSignal<Coordinate | null>(null);

  // Cities state
  const [cityDataset, setCityDataset] = createSignal<CityDataset>('top200');
  const [showAllCities, setShowAllCities] = createSignal(false);

  // Click mode for setting target
  const [clickMode, setClickMode] = createSignal<'target' | null>(null);

  // Cities for map display
  const cities = createMemo(() => getCities(cityDataset()));

  // The two requests are deferred async memos with a loading value: the page never waits for them at
  // a boundary, and the last count and the last pairs stay on screen while the next load. Each answer
  // carries what it answers, which is how "still loading" is read. A request that fails answers empty,
  // with a console warning: nothing above shows a failure, and an error left in a memo would stop Solid.

  // Load city data when dataset changes
  const cityData = createDeferred<CityData>(
    () => {
      const dataset = cityDataset();
      return loadCityData(dataset).then(
        () => ({ dataset, count: getCityCount(dataset) }),
        (e) => {
          console.warn('[cities] the city list failed to load:', e);
          return { dataset, count: 0 };
        },
      );
    },
    { loadingValue: NO_DATA },
  );
  const cityCount = () => cityData().count;

  // Search cities when the target or the dataset changes. With no target the last pairs stay.
  const citySearch = createDeferred<CitySearch>(
    (last) => {
      const t = target();
      const dataset = cityDataset();
      if (!t) return last ?? NO_SEARCH;
      return findBestCityPairs(t, dataset, 50).then(
        (pairs) => ({ target: t, dataset, pairs }),
        (e) => {
          console.warn('[cities] the search failed:', e);
          return { target: t, dataset, pairs: [] };
        },
      );
    },
    { loadingValue: NO_SEARCH },
  );
  const cityResults = () => citySearch().pairs;
  const isLoadingCities = () => {
    const dataset = cityDataset();
    const t = target();
    const search = citySearch();
    return cityData().dataset !== dataset || (t !== null && (search.target !== t || search.dataset !== dataset));
  };
  // The first pair is selected again whenever a search lands.
  const [selectedCityIndex, setSelectedCityIndex] = createSignal(() => {
    citySearch();
    return 0;
  });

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

  // Restore saved target on mount
  onSettled(() => {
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
