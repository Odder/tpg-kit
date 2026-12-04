// The tool's start() (D47): the polygon filter and the KML overlay stores restore themselves from
// localStorage, the polygon filter first. tool.ts's start() loads this module and calls it once, at the
// site's start, after the site's API (and so its fetch, siteFetch()) is installed. Each restore starts
// the My Maps read and returns: a stored link that no longer loads is warned about and forgotten.
import { restoreKmlOverlay } from './stores/kml-overlay';
import { restorePolygonFilter } from './stores/polygon-filter';

export function start(): void {
  restorePolygonFilter();
  restoreKmlOverlay();
}
