// distance-format.ts is the settings store's distance formatting with the unit and precision
// passed in. This pins it to a reference copy of those functions, below, verbatim but for
// `settings()`, which is a stub here, and the locale (en-US for everyone, where it was the
// browser's), compared over every unit, every precision and a grid of distances.
import { describe, expect, it } from 'vitest';
import {
  convertDistance,
  DISTANCE_UNITS,
  formatDistance,
  getDistanceUnitLabel,
  getSmallDistanceUnit,
  isDistanceUnit,
  kmFromDisplay,
  pickDistanceUnit,
  type DistanceUnit,
  type PrecisionMode,
} from './distance-format';

/** The reference settings-store functions, reading a stubbed settings(). */
function oldSettingsFormatting(settings: () => { distanceUnit: DistanceUnit; precisionMode: PrecisionMode }) {
  // ─── Unit conversion ────────────────────────────────────────
  // Everything is stored and computed in kilometres internally; units only
  // affect how distances are displayed and how distance *inputs* are read back.
  const KM_TO_MILES = 0.621371;
  // 1 smoot = Oliver Smoot's height = 67 inches = 1.7018 m (the MIT bridge unit).
  const SMOOTS_PER_KM = 1000 / 1.7018;

  interface UnitConfig {
    /** Multiply a value in km by this to get the value in this unit. */
    perKm: number;
    /** Short label for the main unit. */
    label: string;
    /** Label for the sub-unit used below 1 main unit. */
    smallLabel: string;
    /** How many sub-units make one main unit. */
    smallPerUnit: number;
  }

  const UNIT_CONFIG: Record<DistanceUnit, UnitConfig> = {
    km: { perKm: 1, label: 'km', smallLabel: 'm', smallPerUnit: 1000 },
    miles: { perKm: KM_TO_MILES, label: 'mi', smallLabel: 'ft', smallPerUnit: 5280 },
    smoots: { perKm: SMOOTS_PER_KM, label: 'smoots', smallLabel: 'smoots', smallPerUnit: 1 },
  };

  function unitConfig(): UnitConfig {
    return UNIT_CONFIG[settings().distanceUnit] ?? UNIT_CONFIG.km;
  }

  /**
   * Format distance for display based on current settings
   * @param km - Distance in kilometers
   */
  function formatDistance(km: number): string {
    const precision = settings().precisionMode;
    const cfg = unitConfig();

    const value = km * cfg.perKm;
    const unitLabel = cfg.label;
    const smallUnitLabel = cfg.smallLabel;
    const smallMultiplier = cfg.smallPerUnit;

    if (precision === 'fixed') {
      // Fixed precision: always 3 decimals for the main unit, whole sub-units below 1
      if (value < 1) {
        return `${Math.round(value * smallMultiplier)} ${smallUnitLabel}`;
      }
      return `${value.toFixed(3)} ${unitLabel}`;
    }

    // Smart precision (current behavior)
    if (value < 1) {
      return `${Math.round(value * smallMultiplier)} ${smallUnitLabel}`;
    } else if (value < 10) {
      return `${value.toFixed(2)} ${unitLabel}`;
    } else if (value < 100) {
      return `${value.toFixed(1)} ${unitLabel}`;
    } else {
      return `${Math.round(value).toLocaleString('en-US')} ${unitLabel}`;
    }
  }

  /**
   * Get raw distance value in current unit
   * @param km - Distance in kilometers
   */
  function convertDistance(km: number): number {
    return km * unitConfig().perKm;
  }

  /**
   * Inverse of convertDistance: read a value typed by the user (in the current
   * display unit) back into kilometres for internal storage / geometry.
   */
  function kmFromDisplay(value: number): number {
    return value / unitConfig().perKm;
  }

  /**
   * Get the current distance unit label
   */
  function getDistanceUnitLabel(): string {
    return unitConfig().label;
  }

  /** The sub-unit for short distances (m, ft, …): its label and how many make a kilometre. */
  function getSmallDistanceUnit(): { label: string; perKm: number } {
    const cfg = unitConfig();
    return { label: cfg.smallLabel, perKm: cfg.perKm * cfg.smallPerUnit };
  }

  return { formatDistance, convertDistance, kmFromDisplay, getDistanceUnitLabel, getSmallDistanceUnit };
}

const UNITS: DistanceUnit[] = ['km', 'miles', 'smoots'];
const PRECISIONS: PrecisionMode[] = ['smart', 'fixed'];
// Across every branch boundary of every unit: sub-unit, < 10, < 100, ≥ 100 (km, mi and smoots).
const KMS = [
  0, 0.0001, 0.0004, 0.0017, 0.0018, 0.25, 0.5, 0.9996, 0.9999, 1, 1.5, 1.609, 1.6094, 5.555, 9.995, 9.999, 10, 16.09, 55.55, 99.95, 99.99, 100, 160.9, 999.5,
  1000, 12345.6, 20015, 40030,
];

describe('distance formatting, unit and precision passed in', () => {
  it('equals the reference settings functions for every unit, precision and distance', () => {
    for (const unit of UNITS) {
      for (const precision of PRECISIONS) {
        const old = oldSettingsFormatting(() => ({ distanceUnit: unit, precisionMode: precision }));
        for (const km of KMS) {
          expect(formatDistance(km, { unit, precision })).toBe(old.formatDistance(km));
          expect(convertDistance(km, { unit })).toBe(old.convertDistance(km));
          expect(kmFromDisplay(km, { unit })).toBe(old.kmFromDisplay(km));
          // precision never changes the conversions
          expect(convertDistance(km, { unit, precision })).toBe(old.convertDistance(km));
        }
        expect(getDistanceUnitLabel({ unit })).toBe(old.getDistanceUnitLabel());
        expect(getSmallDistanceUnit({ unit })).toEqual(old.getSmallDistanceUnit());
      }
    }
  });

  it('defaults to the settings defaults: km and smart', () => {
    const old = oldSettingsFormatting(() => ({ distanceUnit: 'km', precisionMode: 'smart' }));
    for (const km of KMS) {
      expect(formatDistance(km)).toBe(old.formatDistance(km));
      expect(formatDistance(km, {})).toBe(old.formatDistance(km));
      expect(formatDistance(km, { precision: 'fixed' })).toBe(oldSettingsFormatting(() => ({ distanceUnit: 'km', precisionMode: 'fixed' })).formatDistance(km));
      expect(convertDistance(km)).toBe(old.convertDistance(km));
      expect(kmFromDisplay(km)).toBe(old.kmFromDisplay(km));
    }
    expect(getDistanceUnitLabel()).toBe('km');
    expect(getSmallDistanceUnit()).toEqual({ label: 'm', perKm: 1000 });
  });

  it('an unknown unit (an old saved setting) falls back to km', () => {
    const bogus = 'leagues' as DistanceUnit;
    const old = oldSettingsFormatting(() => ({ distanceUnit: bogus, precisionMode: 'smart' }));
    for (const km of KMS) {
      expect(formatDistance(km, { unit: bogus })).toBe(old.formatDistance(km));
      expect(convertDistance(km, { unit: bogus })).toBe(old.convertDistance(km));
    }
    expect(getDistanceUnitLabel({ unit: bogus })).toBe('km');
  });

  it('formats below 100 units with no locale involved', () => {
    expect(formatDistance(0.25)).toBe('250 m');
    expect(formatDistance(1.5)).toBe('1.50 km');
    expect(formatDistance(42)).toBe('42.0 km');
    expect(formatDistance(1.5, { precision: 'fixed' })).toBe('1.500 km');
    expect(formatDistance(0.001, { unit: 'miles' })).toBe('3 ft');
    expect(formatDistance(0.0017, { unit: 'smoots' })).toBe('1 smoots');
  });

  it('takes a fixed number of decimals, in place of the precision', () => {
    expect(formatDistance(152.404, { decimals: 2 })).toBe('152.40 km');
    expect(formatDistance(152.404, { decimals: 0 })).toBe('152 km');
    expect(formatDistance(152.404, { unit: 'miles', decimals: 2 })).toBe('94.70 mi');
    expect(formatDistance(152.404, { unit: 'miles', decimals: 2, precision: 'fixed' })).toBe('94.70 mi');
    // Below one of the unit it's the sub-unit, whole.
    expect(formatDistance(0.0424, { decimals: 2 })).toBe('42 m');
    expect(formatDistance(0.1, { unit: 'miles', decimals: 2 })).toBe('328 ft');
    expect(formatDistance(1.60934, { unit: 'miles', decimals: 0 })).toBe('1 mi');
    expect(formatDistance(0.9994, { decimals: 0 })).toBe('999 m');
    // A smoot is 1.7 m: a hundredth of one says nothing.
    expect(formatDistance(0.5, { unit: 'smoots', decimals: 2 })).toBe('294 smoots');
  });
});

describe('which unit', () => {
  it('knows the units, and nothing else, whatever it is asked about', () => {
    expect(DISTANCE_UNITS.every(isDistanceUnit)).toBe(true);
    for (const other of ['parsecs', 'constructor', '', 'KM', null, undefined, 1, {}]) expect(isDistanceUnit(other)).toBe(false);
  });

  it("is the first choice that is one, else km: the user's, then the TPG's", () => {
    expect(pickDistanceUnit('smoots', 'miles')).toBe('smoots');
    expect(pickDistanceUnit('km', 'miles')).toBe('km');
    expect(pickDistanceUnit(undefined, 'miles')).toBe('miles');
    expect(pickDistanceUnit('parsecs', 'miles')).toBe('miles');
    expect(pickDistanceUnit(undefined, undefined)).toBe('km');
    expect(pickDistanceUnit()).toBe('km');
  });
});
