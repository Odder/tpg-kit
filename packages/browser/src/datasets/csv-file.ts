// The browser half of the CSV parser: a CSV file read whole or, past 20 MB, streamed, and the
// uploads kept in localStorage. The text parser and its column detection are @tpg-kit/import's.
//
// The WASM byte parser is another adapter's kernel, so it comes through a slot the app installs
// (D31, D39): isWasmReady and wasmParseCSVBytes below stand for it, and with nothing installed big
// files take the JS streaming path, the same path they take before the WASM module is ready.
import type { Point } from '@tpg-kit/geo';
import { startTimer, logBatch } from '@tpg-kit/base';
import {
  analyzeColumnTypes,
  DEFAULT_RADIUS_KM,
  detectColumnsFromHeaders,
  isLikelyHeader,
  parseCSV,
  preprocessLine,
  type ColumnMapping,
  type ParseOptions,
} from '@tpg-kit/import';

/** A kernel that parses a large CSV file's bytes: @tpg-kit/geo-wasm's isWasmReady and wasmParseCSVBytes. */
export interface CsvBytesParser {
  isReady(): boolean;
  parseBytes(file: File, defaultRadius?: number): Promise<Point[]>;
}

let bytesParser: CsvBytesParser | null = null;

/** Install the byte parser (the app passes geo-wasm's). null removes it. */
export function setCsvBytesParser(parser: CsvBytesParser | null): void {
  bytesParser = parser;
}

const isWasmReady = (): boolean => bytesParser?.isReady() ?? false;
const wasmParseCSVBytes = (file: File, defaultRadius?: number): Promise<Point[]> =>
  bytesParser ? bytesParser.parseBytes(file, defaultRadius) : Promise.reject(new Error('WASM not initialized'));

const STORAGE_PREFIX = 'tpg_csv_';

interface StoredData {
  content: string;
  filename: string | null;
  savedAt: number;
}

const LARGE_FILE_THRESHOLD = 20 * 1024 * 1024; // 20MB

/**
 * Zero-allocation line parser for the streaming fast path.
 * Uses indexOf loop instead of split/regex/trim for minimal GC pressure.
 */
function parseFastLine(line: string, latCol: number, lngCol: number, defaultRadius: number): Point | null {
  // Find column positions via indexOf(',') loop
  let colStart = 0;
  let col = 0;
  let latStr = '';
  let lngStr = '';
  const maxCol = Math.max(latCol, lngCol);

  for (let i = 0; i <= line.length; i++) {
    if (i === line.length || line.charCodeAt(i) === 44 /* comma */) {
      if (col === latCol) {
        latStr = line.substring(colStart, i);
      } else if (col === lngCol) {
        lngStr = line.substring(colStart, i);
      }
      col++;
      colStart = i + 1;
      if (col > maxCol) break;
    }
  }

  if (!latStr || !lngStr) return null;

  const lat = +latStr;
  const lng = +lngStr;

  // NaN check + range validation
  if (lat !== lat || lng !== lng) return null;
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return null;

  return { lat, lng, radius: defaultRadius };
}

/**
 * Streaming chunked parser for large CSV files.
 * Reads ~1MB chunks via ReadableStream to avoid loading the entire file into memory.
 * No deduplication — for large files the cost is not worth the memory.
 */
async function parseLargeCSV(file: File, options: ParseOptions = {}): Promise<Point[]> {
  const timer = startTimer('CSV', 'parseLargeCSV');
  const defaultRadius = options.defaultRadius ?? DEFAULT_RADIUS_KM;

  const reader = file.stream().getReader();
  const decoder = new TextDecoder('utf-8', { fatal: false });

  const points: Point[] = [];

  // Phase 1: Read first chunk(s) to collect lines for column detection
  // We keep ALL lines from these chunks — not just the 21 sample lines —
  // so nothing is lost at the chunk boundary.
  const firstChunkLines: string[] = [];
  let leftover = '';
  let mapping: ColumnMapping | null = null;
  let dataStartOffset = 0;
  let totalLinesProcessed = 0;

  while (firstChunkLines.length < 21) {
    const { done, value } = await reader.read();
    if (done) break;

    const chunk = leftover + decoder.decode(value, { stream: true });
    const lines = chunk.split('\n');
    leftover = lines.pop() || ''; // Last partial line

    for (const line of lines) {
      const trimmed = line.trim();
      if (trimmed.length === 0 || trimmed.startsWith('#')) continue;
      firstChunkLines.push(trimmed);
    }
  }

  // Use first 21 lines as sample for column detection
  const sampleLines = firstChunkLines.slice(0, 21);

  if (sampleLines.length > 0) {
    const processed = sampleLines.map((l) => preprocessLine(l));
    const firstRowParts = processed[0].parts;
    const hasHeader = firstRowParts.every((part) => isLikelyHeader(part));

    if (hasHeader) {
      mapping = detectColumnsFromHeaders(firstRowParts);
      dataStartOffset = 1;
    }

    if (!mapping) {
      const dataRows = processed.slice(dataStartOffset).map((p) => p.parts);
      const sampleRows = dataRows.slice(0, 20);
      mapping = analyzeColumnTypes(sampleRows);
    }
  }

  // Fallback if detection fails
  if (!mapping) {
    mapping = { lat: 0, lng: 1 };
  }

  const latCol = mapping.lat;
  const lngCol = mapping.lng;

  // Phase 2: Parse ALL first-chunk lines as data (skip header)
  for (let i = dataStartOffset; i < firstChunkLines.length; i++) {
    const point = parseFastLine(firstChunkLines[i], latCol, lngCol, defaultRadius);
    if (point) points.push(point);
    totalLinesProcessed++;
  }

  // Phase 3: Stream remaining data
  const processLine = (line: string) => {
    if (line.length === 0) return;
    // Quick skip for comments
    if (line.charCodeAt(0) === 35 /* # */) return;

    const point = parseFastLine(line, latCol, lngCol, defaultRadius);
    if (point) points.push(point);
    totalLinesProcessed++;
  };

  // Process leftover from sample phase
  if (leftover) {
    const lines = leftover.split('\n');
    leftover = '';
    for (const line of lines) {
      processLine(line.trim());
    }
  }

  // Continue reading chunks
  // eslint-disable-next-line no-constant-condition
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;

    const chunk = leftover + decoder.decode(value, { stream: true });
    const lines = chunk.split('\n');
    leftover = lines.pop() || '';

    for (const line of lines) {
      processLine(line.trim());
    }
  }

  // Flush any remaining leftover
  if (leftover.trim()) {
    processLine(leftover.trim());
  }

  // Flush decoder
  decoder.decode(new Uint8Array(0), { stream: false });

  timer.stop({
    fileSize: file.size,
    totalLines: totalLinesProcessed,
    points: points.length,
  });
  logBatch('parseLargeCSV', totalLinesProcessed, timer.elapsed(), {
    points: points.length,
    fileSizeMB: (file.size / (1024 * 1024)).toFixed(1),
  });

  return points;
}

/**
 * Size-gated entry point for CSV file parsing.
 * For files > 20MB, uses streaming chunked parser to avoid OOM.
 * For smaller files, uses the existing parseCSV() path unchanged.
 */
export async function parseCSVFromFile(file: File, options: ParseOptions = {}): Promise<{ points: Point[]; isLargeFile: boolean }> {
  if (file.size > LARGE_FILE_THRESHOLD) {
    // Try WASM byte parser first for large files (fastest path)
    if (isWasmReady()) {
      try {
        const points = await wasmParseCSVBytes(file, options.defaultRadius);
        return { points, isLargeFile: true };
      } catch (e) {
        console.warn('[CSV] WASM parse failed, falling back to JS streaming:', e);
      }
    }
    const points = await parseLargeCSV(file, options);
    return { points, isLargeFile: true };
  }

  const text = await file.text();
  const points = parseCSV(text, options);
  return { points, isLargeFile: false };
}

/**
 * Save CSV content to localStorage
 */
export function saveToStorage(key: string, content: string, filename: string | null = null): boolean {
  try {
    const data: StoredData = {
      content,
      filename,
      savedAt: Date.now(),
    };
    localStorage.setItem(STORAGE_PREFIX + key, JSON.stringify(data));
    console.log(`DataLoader: Saved ${key} to storage (${content.length} chars)`);
    return true;
  } catch (e) {
    console.warn('DataLoader: Could not save to localStorage:', e);
    return false;
  }
}

/**
 * Load CSV content from localStorage
 */
export function loadFromStorage(key: string): StoredData | null {
  try {
    const raw = localStorage.getItem(STORAGE_PREFIX + key);
    if (!raw) return null;
    return JSON.parse(raw) as StoredData;
  } catch (e) {
    console.warn('DataLoader: Could not load from localStorage:', e);
    return null;
  }
}
