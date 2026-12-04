import { Show, type Accessor } from 'solid-js';
import { Map as MapComponent } from '@tpg-kit/map';
import { MarkerLayer, CircleLayer, ArcLayer } from '@tpg-kit/map';
import { mapTheme } from '@tpg-kit/shell/settings';
import type { Coordinate } from '@tpg-kit/geo';
import type { CityPair } from '../../cities';

export interface CitiesMapProps {
  target: Accessor<Coordinate | null>;
  onMapClick: (coord: Coordinate) => void;
  onSetTarget: (coord: Coordinate) => void;
  cities: Accessor<Array<{ lat: number; lng: number; n: string }>>;
  showAllCities: Accessor<boolean>;
  selectedCityPair: Accessor<CityPair | null>;
}

export function CitiesMap(props: CitiesMapProps) {
  return (
    <div class="flex-1 relative">
      <MapComponent
        targets={props.target() ? [{ coord: props.target()!, label: 'target' }] : []}
        onMapClick={props.onMapClick}
        onSetTarget={props.onSetTarget}
        showTargetOption={true}
      >
        {/* Target marker */}
        <Show when={props.target()}>
          <MarkerLayer
            id="target"
            points={[props.target()!]}
            color={mapTheme().targetColor}
            size={mapTheme().targetSize}
            strokeWidth={mapTheme().targetBorders ? 2 : 0}
          />
        </Show>

        {/* All cities (small dots) */}
        <Show when={props.showAllCities() && props.cities().length > 0}>
          <CircleLayer
            id="all-cities"
            points={props.cities().map((c) => ({ lat: c.lat, lng: c.lng, description: c.n }))}
            color={mapTheme().colorA}
            minPixelRadius={mapTheme().pointSize}
            strokeWidth={mapTheme().pointBorders ? 1 : 0}
          />
        </Show>

        {/* Selected pair visualization */}
        <Show when={props.selectedCityPair()}>
          {/* City A marker */}
          <MarkerLayer
            id="city-a"
            points={[{ lat: props.selectedCityPair()!.cityA.lat, lng: props.selectedCityPair()!.cityA.lng }]}
            color={mapTheme().colorA}
            size={mapTheme().highlightSize + 2}
            strokeWidth={mapTheme().highlightBorders ? 2 : 0}
          />

          {/* City B marker */}
          <MarkerLayer
            id="city-b"
            points={[{ lat: props.selectedCityPair()!.cityB.lat, lng: props.selectedCityPair()!.cityB.lng }]}
            color={mapTheme().colorB}
            size={mapTheme().highlightSize + 2}
            strokeWidth={mapTheme().highlightBorders ? 2 : 0}
          />

          {/* Midpoint marker */}
          <MarkerLayer
            id="midpoint"
            points={[props.selectedCityPair()!.midpoint]}
            color={mapTheme().colorABDerived}
            size={mapTheme().highlightSize}
            strokeWidth={mapTheme().highlightBorders ? 2 : 0}
          />

          {/* Arc from City A to midpoint */}
          <ArcLayer
            id="arc-a"
            start={{ lat: props.selectedCityPair()!.cityA.lat, lng: props.selectedCityPair()!.cityA.lng }}
            end={props.selectedCityPair()!.midpoint}
            color={mapTheme().colorA}
            width={2}
            dashArray={[4, 4]}
          />

          {/* Arc from City B to midpoint */}
          <ArcLayer
            id="arc-b"
            start={{ lat: props.selectedCityPair()!.cityB.lat, lng: props.selectedCityPair()!.cityB.lng }}
            end={props.selectedCityPair()!.midpoint}
            color={mapTheme().colorB}
            width={2}
            dashArray={[4, 4]}
          />

          {/* Arc from midpoint to target */}
          <Show when={props.target()}>
            <ArcLayer id="arc-target" start={props.selectedCityPair()!.midpoint} end={props.target()!} color={mapTheme().colorABDerived} width={2} />
          </Show>
        </Show>
      </MapComponent>
    </div>
  );
}
