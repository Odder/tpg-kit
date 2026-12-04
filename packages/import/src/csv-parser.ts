import type { Point } from '@tpg-kit/geo';
import { startTimer, logBatch } from '@tpg-kit/base';

export const DEFAULT_RADIUS_KM = 10;

export interface ParseOptions {
  defaultTitle?: boolean;
  defaultRadius?: number;
}

// Column type detection
export interface ColumnMapping {
  lat: number;
  lng: number;
  description?: number;
  /** All header names by column index (for metadata extraction) */
  headers?: string[];
}

// Known header patterns (lowercase)
const LAT_HEADERS = ['lat', 'latitude', 'y'];
const LNG_HEADERS = ['lng', 'lon', 'longitude', 'long', 'x'];
const DESC_HEADERS = ['name', 'description', 'title', 'location', 'place', 'label', 'desc', 'city', 'country', 'address', 'point', 'spot'];

/**
 * Check if a string looks like a header name (not a data value)
 */
export function isLikelyHeader(value: string): boolean {
  const lower = value.toLowerCase().trim();
  // Check against known headers
  if ([...LAT_HEADERS, ...LNG_HEADERS, ...DESC_HEADERS].includes(lower)) {
    return true;
  }
  // Check if it's a number (data values are often numbers)
  if (!isNaN(parseFloat(value))) {
    return false;
  }
  // Short alphabetic strings with no numbers are likely headers
  if (/^[a-zA-Z_\s]{1,20}$/.test(value)) {
    return true;
  }
  return false;
}

/**
 * Detect column mapping from header row
 */
export function detectColumnsFromHeaders(headers: string[]): ColumnMapping | null {
  const mapping: Partial<ColumnMapping> = {};

  headers.forEach((header, index) => {
    const lower = header.toLowerCase().trim();

    if (LAT_HEADERS.includes(lower)) {
      mapping.lat = index;
    } else if (LNG_HEADERS.includes(lower)) {
      mapping.lng = index;
    } else if (DESC_HEADERS.includes(lower)) {
      mapping.description = index;
    }
  });

  // Must have at least lat and lng
  if (mapping.lat !== undefined && mapping.lng !== undefined) {
    return { ...mapping, headers: headers.map((h) => h.trim()) } as ColumnMapping;
  }

  return null;
}

/**
 * Analyze data rows to detect column types
 */
export function analyzeColumnTypes(rows: string[][]): ColumnMapping | null {
  if (rows.length === 0) return null;

  const columnCount = rows[0].length;
  if (columnCount < 2) return null;

  // Analyze each column
  const columnStats: Array<{
    allNumeric: boolean;
    latRange: boolean;
    lngRange: boolean;
    hasText: boolean;
    avgLength: number;
  }> = [];

  for (let col = 0; col < columnCount; col++) {
    let numericCount = 0;
    let latRangeCount = 0;
    let lngRangeCount = 0;
    let textCount = 0;
    let totalLength = 0;

    for (const row of rows) {
      const value = row[col]?.trim() || '';
      totalLength += value.length;

      const num = parseFloat(value);
      if (!isNaN(num)) {
        numericCount++;
        if (num >= -90 && num <= 90) latRangeCount++;
        if (num >= -180 && num <= 180) lngRangeCount++;
      } else if (value.length > 0) {
        textCount++;
      }
    }

    columnStats.push({
      allNumeric: numericCount === rows.length,
      latRange: latRangeCount === rows.length,
      lngRange: lngRangeCount === rows.length,
      hasText: textCount > rows.length * 0.5,
      avgLength: totalLength / rows.length,
    });
  }

  // Find best candidates for each type
  let latCol = -1;
  let lngCol = -1;
  let descCol = -1;

  // First pass: find lat/lng (must be numeric and in range)
  const numericCols = columnStats.map((s, i) => ({ stats: s, index: i })).filter((c) => c.stats.allNumeric);

  // For lat/lng: prefer first two numeric columns that are in appropriate ranges
  // Lat should be -90 to 90, lng should be -180 to 180
  for (const col of numericCols) {
    if (latCol === -1 && col.stats.latRange) {
      latCol = col.index;
    } else if (lngCol === -1 && col.stats.lngRange && col.index !== latCol) {
      lngCol = col.index;
    }
  }

  // If we couldn't find based on ranges, use first two numeric columns
  if (latCol === -1 || lngCol === -1) {
    if (numericCols.length >= 2) {
      latCol = numericCols[0].index;
      lngCol = numericCols[1].index;
    } else {
      return null; // Can't determine lat/lng
    }
  }

  // Find description: prefer text columns, or the column with longest average content
  const textCols = columnStats.map((s, i) => ({ stats: s, index: i })).filter((c) => c.index !== latCol && c.index !== lngCol && c.stats.hasText);

  if (textCols.length > 0) {
    // Pick the one with longest average content
    descCol = textCols.sort((a, b) => b.stats.avgLength - a.stats.avgLength)[0].index;
  } else {
    // Look for non-lat/lng column that might be description (even if numeric like IDs)
    const otherCols = columnStats.map((s, i) => ({ stats: s, index: i })).filter((c) => c.index !== latCol && c.index !== lngCol);

    if (otherCols.length > 0) {
      // Pick the one with longest content
      descCol = otherCols.sort((a, b) => b.stats.avgLength - a.stats.avgLength)[0].index;
    }
  }

  const mapping: ColumnMapping = { lat: latCol, lng: lngCol };
  if (descCol !== -1) mapping.description = descCol;

  return mapping;
}

/**
 * Parse a CSV line with known column mapping
 */
function parseLineWithMapping(parts: string[], mapping: ColumnMapping, options: ParseOptions): Point | null {
  // Get lat/lng
  const latStr = parts[mapping.lat];
  const lngStr = parts[mapping.lng];

  if (!latStr || !lngStr) return null;

  const lat = parseFloat(latStr);
  const lng = parseFloat(lngStr);

  if (isNaN(lat) || isNaN(lng)) return null;
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) {
    console.info(parts);
    return null;
  }

  // Get description
  let description: string | undefined;
  if (mapping.description !== undefined && parts[mapping.description]) {
    description = parts[mapping.description];
  }

  const radius = options.defaultRadius ?? DEFAULT_RADIUS_KM;

  // Collect extra columns as metadata (when headers are available)
  let metadata: Record<string, string | number> | undefined;
  if (mapping.headers) {
    const knownCols = new Set([mapping.lat, mapping.lng, mapping.description]);
    for (let i = 0; i < parts.length; i++) {
      if (knownCols.has(i) || i >= mapping.headers.length) continue;
      const value = parts[i];
      if (!value) continue;
      const header = mapping.headers[i];
      if (!header) continue;
      if (!metadata) metadata = {};
      const num = parseFloat(value);
      metadata[header] = !isNaN(num) && value === String(num) ? num : value;
    }
  }

  return { lat, lng, radius, description, metadata };
}

/**
 * Parse a CSV line into a point object (legacy, for single-line parsing)
 * Supports flexible formats:
 *   - lat,lng
 *   - lat,lng,description
 *   - lat,lng,radius_km
 *   - lat,lng,radius_km,description
 *   - lat,lng,"quoted description",other,fields
 */
export function parseLine(line: string, index = 0, options: ParseOptions = {}): Point | null {
  const trimmed = line.trim();

  // Skip empty lines and comments
  if (trimmed.length === 0 || trimmed.startsWith('#')) {
    return null;
  }

  // Split into fields, dropping empty ones (quoted-ness kept alongside)
  const split = preprocessLine(trimmed);
  const keep = split.parts.map((s) => s !== '');
  const parts = split.parts.filter((_, i) => keep[i]);
  const quoted = split.quoted.filter((_, i) => keep[i]);

  if (parts.length < 2) {
    console.warn(`DataLoader: Line ${index + 1} needs at least lat,lng: ${line}`);
    return null;
  }

  // Parse lat, lng (required)
  const lat = parseFloat(parts[0]);
  const lng = parseFloat(parts[1]);

  if (isNaN(lat) || isNaN(lng)) {
    console.warn(`DataLoader: Invalid lat/lng on line ${index + 1}: ${line}`);
    return null;
  }

  // Validate coordinates
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) {
    console.warn(`DataLoader: Coordinates out of range on line ${index + 1}: ${line}`);
    return null;
  }

  // Process remaining fields
  let description: string | undefined;
  let radius: number | undefined;

  for (let i = 2; i < parts.length; i++) {
    const part = parts[i];

    // A quoted field is text, even when it looks like a number
    if (quoted[i]) {
      if (description === undefined) {
        description = part;
      }
      continue;
    }

    // Try to parse as number
    const num = parseFloat(part);
    if (!isNaN(num)) {
      if (radius === undefined) {
        radius = num;
      }
    } else {
      if (description === undefined) {
        description = part;
      }
    }
  }

  // Use default radius if none found
  if (radius === undefined) {
    radius = options.defaultRadius ?? DEFAULT_RADIUS_KM;
  }

  return {
    lat,
    lng,
    radius,
    description,
  };
}

/**
 * Split one CSV line into its fields, the way every CSV writer (ours included)
 * quotes them: a field that opens with `"` runs to its closing `"`, a comma
 * inside it is text, and `""` inside it is one literal `"`. Lenient where real
 * files are messy: spaces before the opening quote are ignored, a `"` in the
 * middle of an unquoted field (5" tall) is just a character, text after the
 * closing quote is kept, and an unclosed quote runs to the end of the line.
 * Unquoted fields are trimmed; quoted ones keep their content exactly.
 * `quoted[i]` says whether field i was quoted.
 */
export function preprocessLine(line: string): { parts: string[]; quoted: boolean[] } {
  const text = line.trim();
  // The common case (no quotes at all) stays a plain split.
  if (!text.includes('"')) {
    const parts = text.split(',').map((s) => s.trim());
    return { parts, quoted: parts.map(() => false) };
  }

  const parts: string[] = [];
  const quoted: boolean[] = [];
  let i = 0;
  for (;;) {
    let j = i;
    while (text[j] === ' ' || text[j] === '\t') j++;
    if (text[j] === '"') {
      let value = '';
      let k = j + 1;
      while (k < text.length) {
        if (text[k] === '"') {
          if (text[k + 1] === '"') {
            value += '"';
            k += 2;
            continue;
          }
          k++;
          break;
        }
        value += text[k++];
      }
      const comma = text.indexOf(',', k);
      const end = comma === -1 ? text.length : comma;
      parts.push(value + text.slice(k, end).trim());
      quoted.push(true);
      if (comma === -1) break;
      i = comma + 1;
    } else {
      const comma = text.indexOf(',', i);
      const end = comma === -1 ? text.length : comma;
      parts.push(text.slice(i, end).trim());
      quoted.push(false);
      if (comma === -1) break;
      i = comma + 1;
    }
  }
  return { parts, quoted };
}

/**
 * Parse CSV text into an array of points with smart column detection
 */
export function parseCSV(text: string, options: ParseOptions = {}): Point[] {
  const timer = startTimer('CSV', 'parseCSV');

  const splitTimer = startTimer('CSV', 'parseCSV:split');
  const lines = text.split('\n').filter((line) => {
    const trimmed = line.trim();
    return trimmed.length > 0 && !trimmed.startsWith('#');
  });
  splitTimer.stop({ lines: lines.length, chars: text.length });

  if (lines.length === 0) {
    timer.stop({ lines: 0, points: 0 });
    return [];
  }

  // Pre-process all lines
  const preprocessTimer = startTimer('CSV', 'parseCSV:preprocess');
  const processedLines = lines.map((line) => preprocessLine(line));
  preprocessTimer.stop({ lines: lines.length });

  // Check if first row is a header
  const firstRowParts = processedLines[0].parts;
  const hasHeader = firstRowParts.every((part) => isLikelyHeader(part));

  let mapping: ColumnMapping | null = null;
  let dataStartIndex = 0;

  if (hasHeader) {
    // Try to detect from headers
    mapping = detectColumnsFromHeaders(firstRowParts);
    dataStartIndex = 1;
  }

  // If no header mapping, analyze data to detect columns
  if (!mapping) {
    const analyzeTimer = startTimer('CSV', 'parseCSV:analyzeColumns');
    const dataRows = processedLines.slice(dataStartIndex).map((p) => p.parts);
    // Sample up to 20 rows for analysis
    const sampleRows = dataRows.slice(0, 20);
    mapping = analyzeColumnTypes(sampleRows);
    analyzeTimer.stop({ sampleSize: sampleRows.length });
  }

  // If we still couldn't detect, fall back to legacy parsing
  if (!mapping) {
    const legacyTimer = startTimer('CSV', 'parseCSV:legacyParse');
    const points: Point[] = [];
    lines.forEach((line, index) => {
      const point = parseLine(line, index, options);
      if (point) {
        if (options.defaultTitle && !point.description) {
          point.description = `Point ${points.length + 1}`;
        }
        points.push(point);
      }
    });
    legacyTimer.stop({ lines: lines.length, points: points.length });
    logBatch('parseCSV:legacy', lines.length, timer.elapsed(), { points: points.length });
    timer.stop({ lines: lines.length, points: points.length, mode: 'legacy' });
    return points;
  }

  // Parse using detected mapping
  const parseTimer = startTimer('CSV', 'parseCSV:parseWithMapping');
  const points: Point[] = [];
  for (let i = dataStartIndex; i < processedLines.length; i++) {
    const point = parseLineWithMapping(processedLines[i].parts, mapping, options);
    if (point) {
      if (options.defaultTitle && !point.description) {
        point.description = `Point ${points.length + 1}`;
      }
      points.push(point);
    } else {
      console.info(`${point} line has been dropped`);
    }
  }
  parseTimer.stop({ dataLines: processedLines.length - dataStartIndex, points: points.length });

  logBatch('parseCSV', lines.length, timer.elapsed(), { points: points.length, hasHeader });
  timer.stop({ lines: lines.length, points: points.length, hasHeader, mode: 'smart' });

  return points;
}

/**
 * Export points array to CSV format
 */
export function toCSV(points: Point[]): string {
  return (
    points
      .map((point) => {
        const radius = point.radius ?? DEFAULT_RADIUS_KM;
        const description = point.description ? `,"${point.description}"` : '';
        return `${point.lat},${point.lng},${radius}${description}`;
      })
      .join('\n') + '\n'
  );
}
