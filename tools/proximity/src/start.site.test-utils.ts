// The site the start() tests install: Cellery's name with this package's two tools (Proximity and
// the Hashed TPG), on the backend a test names. installSite runs each tool's start() once, after the
// site's API (and so siteFetch()) is installed, as ShellApp does before the first render.
import { MOCK_AREA_MAP } from '@tpg-kit/client/mock';
import { installSite, type SiteConfig } from '@tpg-kit/shell';
import tools from './tool';

/** A stored filter (the mock's map of areas, outside) and overlay (a tracker map), as a reload finds them. */
export const STORED = {
  tpg_polygon_filter_url: MOCK_AREA_MAP.url,
  tpg_polygon_filter_mode: 'outside',
  tpg_kml_overlay_url: 'https://www.google.com/maps/d/viewer?mid=mock-alpha-1',
};

/** The two My Maps exports the restore asks for: the filter's, then the overlay's. */
export const ASKED = ['https://www.google.com/maps/d/kml?mid=mock-area-1&forcekml=1', 'https://www.google.com/maps/d/kml?mid=mock-alpha-1&forcekml=1'];

export function installProximitySite(backend: SiteConfig['backend']): void {
  installSite({
    name: "Cellery's TPG Tools",
    description: "For Proximity's start() tests.",
    home: '/analysis/proximity',
    nav: [{ id: 'analysis', label: 'Analysis', color: 'accent-blue', icon: 'M0 0', defaultPath: '/analysis/proximity' }],
    tools,
    backend,
  });
}

/** Let the restore's reads and parses finish. */
export async function settle(): Promise<void> {
  for (let i = 0; i < 40; i++) await new Promise<void>((r) => setTimeout(r, 0));
}
