/** Formatting for Star Pinpoint. */
import { convertDistance, formatDistance, getDistanceUnitLabel, kmFromDisplay } from '@tpg-kit/shell/settings';

/** Every UTC offset in use, minutes east of UTC. */
export const UTC_OFFSETS = [
  -720, -660, -600, -570, -540, -480, -420, -360, -300, -240, -210, -180, -120, -60, 0, 60, 120, 180, 210, 240, 270, 300, 330, 345, 360, 390, 420, 480, 525,
  540, 570, 600, 630, 660, 720, 765, 780, 840,
];

export function formatOffset(min: number): string {
  if (min === 0) return 'UTC';
  const sign = min > 0 ? '+' : '−';
  const a = Math.abs(min);
  const h = Math.floor(a / 60),
    m = a % 60;
  return `UTC${sign}${h}${m ? `:${String(m).padStart(2, '0')}` : ''}`;
}

/** How far, as roughly as the stars know it, in the reader's unit: one decimal under ten, whole, then whole hundreds from 1,000. */
export function formatKm(km: number): string {
  const value = convertDistance(km);
  if (value >= 1000) return formatDistance(kmFromDisplay(Math.round(value / 100) * 100), { decimals: 0 });
  return formatDistance(km, { decimals: value < 10 ? 1 : 0 });
}

/** A rule of thumb, or a range of one, in the reader's unit and to two figures: "110 km", "62–120 mi". */
export function formatAbout(...kms: number[]): string {
  return `${kms.map((km) => Number(convertDistance(km).toPrecision(2)).toLocaleString('en-US')).join('–')} ${getDistanceUnitLabel()}`;
}

export function formatLatLng(lat: number, lng: number, digits = 3): string {
  return `${Math.abs(lat).toFixed(digits)}°${lat >= 0 ? 'N' : 'S'} ${Math.abs(lng).toFixed(digits)}°${lng >= 0 ? 'E' : 'W'}`;
}

/** 1σ semi-major → the radius that holds ~95 % of a 2-D Gaussian. */
export const TO_95 = 2.45;
