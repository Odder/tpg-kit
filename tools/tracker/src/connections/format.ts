export const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;

/** Counts that can get astronomical (shortest chains multiply hop by hop). */
export function formatCount(n: number): string {
  if (n < 1e6) return Math.round(n).toLocaleString('en-US');
  if (n < 1e9) return `${(n / 1e6).toFixed(1)} million`;
  return n.toExponential(1).replace('e+', '×10^');
}
