import { LayerIcons, type LayerOption } from './MapDisplayOptions';
import type { KmlOverlayState } from './settings';
import { DEFAULT_THEME, THEMES } from '@tpg-kit/tokens';

/**
 * Build the Geo Overlay layer option for MapDisplayOptions.
 * Shared across all map pages.
 */
export function getKmlLayerOption(kml: KmlOverlayState): LayerOption {
  const { kmlData, kmlFileName, kmlVisible, kmlLoading, setKmlVisible, promptKmlUpload, clearKml, loadFromMyMapsUrl, isMyMapsUrl } = kml;
  const hasData = !!kmlData();
  const loading = kmlLoading();
  return {
    id: 'kml-overlay',
    label: 'Geo Overlay',
    icon: LayerIcons.kml,
    color: THEMES[DEFAULT_THEME]['accent-orange'],
    checked: kmlVisible(),
    onChange: (checked: boolean) => {
      setKmlVisible(checked);
    },
    description: loading ? 'Loading...' : hasData ? kmlFileName() || 'Loaded' : 'No file loaded',
    subSettings: [
      {
        type: 'button' as const,
        label: 'File',
        value: '',
        buttonLabel: hasData ? 'Replace' : 'Upload file',
        onChange: () => promptKmlUpload(),
      },
      {
        type: 'button' as const,
        label: 'My Maps',
        value: '',
        buttonLabel: loading ? 'Loading...' : 'Import URL',
        onChange: () => {
          const url = prompt('Paste a Google My Maps URL:');
          if (!url) return;
          if (!isMyMapsUrl(url)) {
            alert('Not a valid Google My Maps URL.\n\nExpected: https://www.google.com/maps/d/view?mid=...');
            return;
          }
          loadFromMyMapsUrl(url).catch((e) => {
            console.error('[KML] My Maps import failed:', e);
            alert(`Failed to import: ${e instanceof Error ? e.message : 'Unknown error'}`);
          });
        },
      },
      ...(hasData
        ? [
            {
              type: 'button' as const,
              label: 'Clear',
              value: '',
              buttonLabel: 'Remove',
              buttonVariant: 'danger' as const,
              onChange: () => clearKml(),
            },
          ]
        : []),
    ],
  };
}
