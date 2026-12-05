// The map in Review: a stand-in for <Map> that writes what the review hands it
// into the DOM (every prop that isn't a function or the children, as JSON: the camera, the targets, the
// right-click menu's entries) and gives its children a map to draw on, ui/map's recording MapLibre fake,
// ready at once, so the review's layers and the Street View cone (its source, layers and two markers) go
// into the fake's trace. The map itself is @tpg-kit/map's, with goldens of its own in ui/map; what
// matters here is what the review asks of it, and what it does with the map's callbacks, which a step
// calls as the map would (a right-click menu entry picked at a place). The tools/boards probe's shape,
// with what the cone asks of a map besides: dragPan, which a drag of its handle turns off and on again.
//
// submissions.equivalence.test.tsx makes one over @tpg-kit/map's MapContext provider. Each tab is a fresh module
// registry, and the cases module isn't in it, so what the cases read (the map on screen, its props, the
// trace and the markers) is kept on globalThis.
import type { JSX } from '@solidjs/web';
import { splitProps } from 'solid-js';
import { FakeMap, markers, trace } from '../../../ui/map/src/fake-maplibre.test-utils';

// biome-ignore lint/suspicious/noExplicitAny: the MapContext provider, taken as it is.
type Provider = (props: { value: any; children: JSX.Element }) => JSX.Element;

/** What the cases read of the review's map, in whichever registry drew it. */
export interface ReviewMapProbe {
  map: FakeMap | null;
  props: Record<string, unknown> | null;
  /** The fake's trace and markers, as this registry's fake holds them. */
  trace: () => string[];
  markers: () => { options: { element: HTMLElement } }[];
}

const KEY = '__tpgReviewMapProbe';

/** The probe of the map mounted last (null before any). */
export function reviewMap(): ReviewMapProbe | null {
  return ((globalThis as Record<string, unknown>)[KEY] as ReviewMapProbe | undefined) ?? null;
}

/** Forget the map (a case's start). */
export function resetReviewMap(): void {
  delete (globalThis as Record<string, unknown>)[KEY];
}

/** The fake, with the map's drag-to-pan handler the cone turns off while its handle is dragged. */
class ReviewFakeMap extends FakeMap {
  dragPan = {
    disable: () => {
      trace.push('dragPan.disable');
    },
    enable: () => {
      trace.push('dragPan.enable');
    },
  };
}

export function makeReviewMapProbe(MapProvider: Provider) {
  return function Map(props: { children?: JSX.Element; [prop: string]: unknown }) {
    const [own, rest] = splitProps(props, ['children']);
    const map = new ReviewFakeMap();
    (globalThis as Record<string, unknown>)[KEY] = { map, props: rest, trace: () => trace, markers: () => markers } satisfies ReviewMapProbe;
    return (
      <div data-probe="Map" data-props={JSON.stringify(rest)}>
        <MapProvider value={{ map: () => map, isReady: () => true }}>{own.children}</MapProvider>
      </div>
    );
  };
}
