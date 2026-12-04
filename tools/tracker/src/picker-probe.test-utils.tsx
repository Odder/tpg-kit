// The data-source picker in the Connections cases, as the map is a probe: a
// stand-in for DataSourcePicker that writes what the page hands it into the DOM (every prop that
// isn't a function, as JSON, and which mount it is: My list remounts it after each player it hands
// over) and keeps its onDataLoaded, so a case can load a player through it as a person does. The
// picker itself is @tpg-kit/widgets', with goldens of its own in ui/widgets (its datasources
// goldens); what matters here is what My list does with the player it hands over.
import { onCleanup, splitProps } from 'solid-js';

type OnData = (points: { lat: number; lng: number }[], source: string, name: string, id?: string) => void;

/** The mounted picker's onDataLoaded, and how many pickers mounted, while a case runs. */
export const pickerProbe: { onDataLoaded: OnData | null; mounts: number } = { onDataLoaded: null, mounts: 0 };

export function resetPicker(): void {
  pickerProbe.onDataLoaded = null;
  pickerProbe.mounts = 0;
}

/** Load a player through the mounted picker, as it hands one over. */
export function pickerLoads(points: { lat: number; lng: number }[], source: string, name: string, id?: string): void {
  if (!pickerProbe.onDataLoaded) throw new Error('no picker mounted');
  pickerProbe.onDataLoaded(points, source, name, id);
}

export function DataSourcePicker(props: { onDataLoaded: OnData; [prop: string]: unknown }) {
  const [own, rest] = splitProps(props, ['onDataLoaded']);
  const mount = ++pickerProbe.mounts;
  const handOver: OnData = (...args) => own.onDataLoaded(...args);
  pickerProbe.onDataLoaded = handOver;
  onCleanup(() => {
    if (pickerProbe.onDataLoaded === handOver) pickerProbe.onDataLoaded = null;
  });
  return <div data-probe="DataSourcePicker" data-mount={String(mount)} data-props={JSON.stringify(rest)} />;
}
