// Distance units and their formatting. The unit and the precision
// come in as options (default km and smart, the settings defaults); the app passes the user's.
export type DistanceUnit = 'km' | 'miles' | 'smoots';
export type PrecisionMode = 'smart' | 'fixed';

/** How to show a distance: the unit (default 'km') and the precision (default 'smart'). */
export interface DistanceFormatOptions {
  unit?: DistanceUnit;
  precision?: PrecisionMode;
  /**
   * Exactly this many decimals, in place of the precision: a column whose distances should line up.
   * A unit with no sub-unit (smoots, 1.7 m each) has none.
   */
  decimals?: number;
}

/** Every unit, in the order a picker lists them. */
export const DISTANCE_UNITS: readonly DistanceUnit[] = ['km', 'miles', 'smoots'];

/** Is this one of the units? For a value from outside: a stored setting, a file, a published board. */
export function isDistanceUnit(value: unknown): value is DistanceUnit {
  return (DISTANCE_UNITS as readonly unknown[]).includes(value);
}

/**
 * The unit to show a distance in: the first choice that is one, else km. Pass who decides in order,
 * as `pickDistanceUnit(whatTheUserPicked, whatTheTpgUses)`.
 */
export function pickDistanceUnit(...choices: unknown[]): DistanceUnit {
  return choices.find(isDistanceUnit) ?? 'km';
}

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

function unitConfig(unit: DistanceUnit = 'km'): UnitConfig {
  return UNIT_CONFIG[unit] ?? UNIT_CONFIG.km;
}

/**
 * Format distance for display in the given unit and precision (default km, smart)
 * @param km - Distance in kilometers
 */
export function formatDistance(km: number, { unit, precision = 'smart', decimals }: DistanceFormatOptions = {}): string {
  const cfg = unitConfig(unit);

  const value = km * cfg.perKm;
  const unitLabel = cfg.label;
  const smallUnitLabel = cfg.smallLabel;
  const smallMultiplier = cfg.smallPerUnit;

  if (decimals !== undefined) {
    // A hair under one of the unit is one of it: 1 mi, not 5,280 ft.
    const small = Math.round(value * smallMultiplier);
    if (small < smallMultiplier) return `${small.toLocaleString('en-US')} ${smallUnitLabel}`;
    const digits = smallMultiplier === 1 ? 0 : decimals;
    return `${value.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits })} ${unitLabel}`;
  }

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
 * Get raw distance value in the given unit (default km)
 * @param km - Distance in kilometers
 */
export function convertDistance(km: number, { unit }: DistanceFormatOptions = {}): number {
  return km * unitConfig(unit).perKm;
}

/**
 * Inverse of convertDistance: read a value typed in the given display unit
 * (default km) back into kilometres for internal storage / geometry.
 */
export function kmFromDisplay(value: number, { unit }: DistanceFormatOptions = {}): number {
  return value / unitConfig(unit).perKm;
}

/**
 * Get the label of the given distance unit (default km)
 */
export function getDistanceUnitLabel({ unit }: DistanceFormatOptions = {}): string {
  return unitConfig(unit).label;
}

/** The sub-unit for short distances (m, ft, …): its label and how many make a kilometre. */
export function getSmallDistanceUnit({ unit }: DistanceFormatOptions = {}): { label: string; perKm: number } {
  const cfg = unitConfig(unit);
  return { label: cfg.smallLabel, perKm: cfg.perKm * cfg.smallPerUnit };
}
