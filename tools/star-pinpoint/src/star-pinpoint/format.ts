/** Formatting for Star Pinpoint. */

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

export function formatKm(km: number): string {
  if (km < 10) return `${km.toFixed(1)} km`;
  if (km < 1000) return `${Math.round(km)} km`;
  return `${(Math.round(km / 100) * 100).toLocaleString('en')} km`;
}

export function formatLatLng(lat: number, lng: number, digits = 3): string {
  return `${Math.abs(lat).toFixed(digits)}°${lat >= 0 ? 'N' : 'S'} ${Math.abs(lng).toFixed(digits)}°${lng >= 0 ? 'E' : 'W'}`;
}

/** 1σ semi-major → the radius that holds ~95 % of a 2-D Gaussian. */
export const TO_95 = 2.45;
