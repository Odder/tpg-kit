// The reader's distance unit, as a chip in the masthead. It's the setting the main site has in its
// Settings, which a board, with no nav, has no way to open.
import { type DistanceUnit, getDistanceUnitLabel } from '@tpg-kit/base';
import { distanceUnit, setSettings, settings } from '@tpg-kit/shell/settings';

/** `tpgUnit` is what Automatic shows here: the TPG's own unit (absent: km). */
export function UnitSwitch(props: { tpgUnit: DistanceUnit | undefined }) {
  return (
    <label class="lb-chip lb-chip-btn lb-unit" title="Distance unit, here and on the rest of the site">
      <span aria-hidden="true">{getDistanceUnitLabel({ unit: distanceUnit() })}</span>
      <svg
        class="lb-caret"
        width="12"
        height="12"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="2.2"
        stroke-linecap="round"
        stroke-linejoin="round"
        aria-hidden="true"
      >
        <path d="M6 9l6 6 6-6" />
      </svg>
      <select
        aria-label="Distance unit"
        value={settings().pickedUnit ?? ''}
        onChange={(e) => setSettings({ pickedUnit: (e.currentTarget.value || undefined) as DistanceUnit | undefined })}
      >
        <option value="">Automatic ({getDistanceUnitLabel({ unit: props.tpgUnit })})</option>
        <option value="km">Kilometers (km)</option>
        <option value="miles">Miles (mi)</option>
        <option value="smoots">Smoots</option>
      </select>
    </label>
  );
}
