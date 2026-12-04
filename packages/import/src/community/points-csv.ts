// Points → the raw CSV that gets validated, canonicalized and published.
//
// Shared by the publish picker and My CSV's live sync so both write the same
// shape: lat, lng, (radius), every metadata column, and the name
// (`description`) LAST. Readers of published CSVs still use the original
// header matcher, where the last name-like header wins — putting the real name
// last keeps a `country` or `city` column from being read as the name.

import type { Point } from '@tpg-kit/geo';
import { oneLine } from '@tpg-kit/geo';

const RESERVED = new Set(['lat', 'lng', 'radius', 'description']);

export function pointsToPublishCsv(points: Point[]): string {
  const metaKeys = new Set<string>();
  for (const p of points) {
    if (p.metadata) for (const k of Object.keys(p.metadata)) metaKeys.add(k);
  }
  const keys = [...metaKeys].sort();
  // a metadata column can't reuse a header this file writes itself
  const label = (k: string) => (RESERVED.has(k.toLowerCase()) ? `${k}_column` : k);

  const hasDescription = points.some((p) => p.description);
  const hasRadius = points.some((p) => p.radius != null);
  const headers = ['lat', 'lng'];
  if (hasRadius) headers.push('radius');
  headers.push(...keys.map(label));
  if (hasDescription) headers.push('description');

  const escape = (value: string): string => (/[",\n\r]/.test(value) ? '"' + value.replace(/"/g, '""') + '"' : value);

  const lines: string[] = [headers.map(escape).join(',')];
  for (const p of points) {
    const row: string[] = [String(p.lat), String(p.lng)];
    if (hasRadius) row.push(p.radius != null ? String(p.radius) : '');
    for (const k of keys) {
      const v = p.metadata?.[k];
      row.push(v == null ? '' : escape(String(v)));
    }
    if (hasDescription) row.push(escape(oneLine(p.description ?? '')));
    lines.push(row.join(','));
  }
  return lines.join('\n') + '\n';
}
