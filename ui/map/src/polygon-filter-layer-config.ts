import { LayerIcons, type LayerOption } from './MapDisplayOptions';
import type { PolygonFilterState } from './settings';
import { DEFAULT_THEME, THEMES } from '@tpg-kit/tokens';

export function getPolygonFilterLayerOption(filter: PolygonFilterState): LayerOption {
  const {
    polygonFilterData,
    polygonFilterFileName,
    polygonFilterVisible,
    setPolygonFilterVisible,
    polygonFilterLoading,
    polygonFilterActive,
    promptPolygonFilterUpload,
    clearPolygonFilter,
  } = filter;
  const hasData = !!polygonFilterData();
  const loading = polygonFilterLoading();
  const active = polygonFilterActive();
  return {
    id: 'polygon-filter',
    label: 'Polygon Filter',
    icon: LayerIcons.filter,
    color: active ? THEMES[DEFAULT_THEME]['accent-green'] : '#6b7280',
    checked: polygonFilterVisible(),
    onChange: (checked: boolean) => {
      setPolygonFilterVisible(checked);
    },
    description: loading ? 'Loading...' : hasData ? `${polygonFilterFileName() || 'Loaded'}${active ? ' (active)' : ''}` : 'No filter loaded',
    subSettings: [
      {
        type: 'button' as const,
        label: 'File',
        value: '',
        buttonLabel: hasData ? 'Replace' : 'Upload file',
        onChange: () => promptPolygonFilterUpload(),
      },
      ...(hasData
        ? [
            {
              type: 'button' as const,
              label: 'Clear',
              value: '',
              buttonLabel: 'Remove',
              buttonVariant: 'danger' as const,
              onChange: () => clearPolygonFilter(),
            },
          ]
        : []),
    ],
  };
}
