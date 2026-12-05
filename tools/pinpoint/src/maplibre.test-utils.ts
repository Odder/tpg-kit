// 'maplibre-gl' in Pinpoint's equivalence cases: ui/map's recording fake, whose trace
// holds every source, layer and marker call, with one thing more: a Marker's getElement(), which
// PinpointMapLayers reads to colour and number its landmark markers (the fake keeps the element as
// options.element). pinpoint.equivalence.test.tsx puts it in for the page's 'maplibre-gl'.
import { FakeMarker } from '../../../ui/map/src/fake-maplibre.test-utils';

// The fake whole, but for the Marker below (a module's own export goes before a star's).
export * from '../../../ui/map/src/fake-maplibre.test-utils';

export class Marker extends FakeMarker {
  getElement(): HTMLElement {
    return this.options.element;
  }
}
