/**
 * Color generation utilities for consistent, high-contrast visualization colors
 */

/**
 * Curated palette of maximally distinct colors.
 * Ordered to maximize contrast between adjacent colors.
 * Includes saturated colors, pastels, darks, neutrals, and metallics.
 */
const DISTINCT_COLORS = [
  // Primary batch - very distinct
  '#e74c3c', // red
  '#3498db', // blue
  '#f1c40f', // yellow
  '#2ecc71', // green
  '#9b59b6', // purple
  '#e67e22', // orange
  '#1abc9c', // teal
  '#e91e63', // pink
  '#ffffff', // white
  '#34495e', // dark slate

  // Secondary batch - more variety
  '#00bcd4', // cyan
  '#8b4513', // saddle brown
  '#ffeb3b', // bright yellow
  '#607d8b', // blue grey
  '#ff5722', // deep orange
  '#4caf50', // medium green
  '#795548', // brown
  '#00ff7f', // spring green
  '#c0c0c0', // silver
  '#673ab7', // deep purple

  // Tertiary batch - pastels and darks
  '#ff69b4', // hot pink
  '#ffd700', // gold
  '#40e0d0', // turquoise
  '#dc143c', // crimson
  '#7fff00', // chartreuse
  '#4169e1', // royal blue
  '#ff4500', // orange red
  '#daa520', // goldenrod
  '#98fb98', // pale green
  '#708090', // slate grey

  // Fourth batch - unique colors
  '#ff1493', // deep pink
  '#00ced1', // dark turquoise
  '#ffa500', // orange
  '#8a2be2', // blue violet
  '#adff2f', // green yellow
  '#cd853f', // peru
  '#f0e68c', // khaki
  '#dda0dd', // plum
  '#b0c4de', // light steel blue
  '#556b2f', // dark olive green

  // Fifth batch - more variety
  '#ff6347', // tomato
  '#4682b4', // steel blue
  '#d2691e', // chocolate
  '#9acd32', // yellow green
  '#ba55d3', // medium orchid
  '#f4a460', // sandy brown
  '#20b2aa', // light sea green
  '#87ceeb', // sky blue
  '#cd5c5c', // indian red
  '#bdb76b', // dark khaki

  // Sixth batch - fill out to 60
  '#ee82ee', // violet
  '#ffdab9', // peach puff
  '#6b8e23', // olive drab
  '#48d1cc', // medium turquoise
  '#c71585', // medium violet red
  '#f08080', // light coral
  '#66cdaa', // medium aquamarine
  '#deb887', // burlywood
  '#9370db', // medium purple
  '#3cb371', // medium sea green
];

/**
 * Generate additional colors beyond the curated palette using golden ratio.
 */
function generateExtraColor(index: number): string {
  const PHI = 0.618033988749895;
  const adjustedIndex = index - DISTINCT_COLORS.length;

  // Use golden ratio for hue, vary saturation/lightness for more distinction
  const hue = (adjustedIndex * PHI) % 1;
  const satVariation = adjustedIndex % 3;
  const lightVariation = adjustedIndex % 5;

  const saturation = 0.5 + satVariation * 0.2; // 50%, 70%, 90%
  const lightness = 0.35 + lightVariation * 0.1; // 35% to 75%

  return hslToHex(hue, saturation, lightness);
}

function hslToHex(h: number, s: number, l: number): string {
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => {
    const k = (n + h * 12) % 12;
    const color = l - a * Math.max(Math.min(k - 3, 9 - k, 1), -1);
    return Math.round(255 * color)
      .toString(16)
      .padStart(2, '0');
  };
  return `#${f(0)}${f(8)}${f(4)}`;
}

/**
 * Get a color for a given index.
 * Uses curated palette for first 60 colors, then generates more.
 *
 * @param index - The index (0-based) to get a color for
 * @param seed - Optional seed offset for different color sequences (default: 0)
 * @returns Hex color string (e.g., "#3b82f6")
 */
export function getColor(index: number, seed: number = 0): string {
  const effectiveIndex = (index + seed) % 1000; // Prevent huge numbers

  if (effectiveIndex < DISTINCT_COLORS.length) {
    return DISTINCT_COLORS[effectiveIndex];
  }

  return generateExtraColor(effectiveIndex);
}

/**
 * Generate an array of N high-contrast colors.
 * Colors are deterministic - same N always produces same colors.
 *
 * @param count - Number of colors to generate
 * @param seed - Optional seed offset for different color sequences (default: 0)
 * @returns Array of hex color strings
 */
export function getColors(count: number, seed: number = 0): string[] {
  return Array.from({ length: count }, (_, i) => getColor(i, seed));
}

/**
 * Get a color from a consistent palette based on string ID.
 * Useful when you want the same color for the same entity across views.
 *
 * @param id - String identifier to generate a consistent color for
 * @param seed - Optional seed offset (default: 0)
 * @returns Hex color string
 */
export function getColorForId(id: string, seed: number = 0): string {
  let hash = 0;
  for (let i = 0; i < id.length; i++) {
    hash = (hash << 5) - hash + id.charCodeAt(i);
    hash = hash & hash;
  }
  return getColor(Math.abs(hash) % DISTINCT_COLORS.length, seed);
}
