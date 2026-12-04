/**
 * Settles lat/lng order the headers and value ranges couldn't: whichever order
 * puts more of a sample on land wins. Main thread only (uses the country
 * boundaries the location identifier already loads).
 */
import { identifyLocationsBatch } from './location-identifier';

const SAMPLE = 150;

export interface OrderVerdict {
  swap: boolean;
  /** The winner is clear enough to not ask. */
  sure: boolean;
  onLand: number;
  onLandSwapped: number;
}

export async function settleOrder(lat: ArrayLike<number>, lng: ArrayLike<number>): Promise<OrderVerdict> {
  const rows: number[] = [];
  const n = lat.length;
  const step = Math.max(1, Math.floor(n / SAMPLE));
  for (let r = 0; r < n && rows.length < SAMPLE; r += step) {
    // both orders must be valid for the row to say anything
    if (lat[r] === lat[r] && Math.abs(lng[r]) <= 90) rows.push(r);
  }
  if (rows.length === 0) return { swap: false, sure: false, onLand: 0, onLandSwapped: 0 };
  const key = (a: number, b: number) => `${a.toFixed(4)},${b.toFixed(4)}`;
  const asIs = await identifyLocationsBatch(rows.map((r) => ({ lat: lat[r], lng: lng[r] })));
  const swapped = await identifyLocationsBatch(rows.map((r) => ({ lat: lng[r], lng: lat[r] })));
  let a = 0,
    b = 0;
  for (const r of rows) {
    if (asIs.get(key(lat[r], lng[r]))) a++;
    if (swapped.get(key(lng[r], lat[r]))) b++;
  }
  const fa = a / rows.length,
    fb = b / rows.length;
  return { swap: fb > fa, sure: Math.abs(fa - fb) >= 0.25 && Math.max(fa, fb) >= 0.5, onLand: fa, onLandSwapped: fb };
}
