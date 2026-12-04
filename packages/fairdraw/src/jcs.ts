/**
 * jcs.ts — RFC 8785 JSON Canonicalization Scheme.
 *
 * Produces canonical JSON bytes for deterministic hashing: everyone serializing
 * the same object gets the exact same bytes, so the spec hash (the commitment)
 * is stable regardless of key insertion order. Vendored from the FairDraw POC.
 *
 * RFC 8785: https://www.rfc-editor.org/rfc/rfc8785
 */

import { utf8 } from './hash';

/** Canonicalize any JSON-serializable value to an RFC 8785 string. */
export function canonicalize(value: unknown): string {
  return serializeValue(value);
}

/** Canonicalize and return UTF-8 bytes (what gets hashed). */
export function canonicalizeToBytes(value: unknown): Uint8Array {
  return utf8(canonicalize(value));
}

function serializeValue(value: unknown): string {
  if (value === null) return 'null';
  const type = typeof value;
  if (type === 'boolean') return value ? 'true' : 'false';
  if (type === 'number') return serializeNumber(value as number);
  if (type === 'string') return serializeString(value as string);
  if (Array.isArray(value)) return serializeArray(value);
  if (type === 'object') return serializeObject(value as Record<string, unknown>);
  if (type === 'undefined') throw new Error('JCS: cannot serialize undefined');
  throw new Error(`JCS: cannot serialize value of type ${type}`);
}

function serializeNumber(num: number): string {
  if (!Number.isFinite(num)) throw new Error('JCS: cannot serialize Infinity or NaN');
  if (num === 0) return '0'; // collapse -0 and 0
  // JS' shortest round-tripping representation satisfies RFC 8785 for the
  // integer / plain-decimal values our contracts use.
  return String(num);
}

/**
 * RFC 8785 string escaping. JSON.stringify already produces the required minimal
 * escaping (control chars via \b \t \n \f \r or \u00xx, plus " and \, and does
 * NOT escape '/' or non-ASCII), so we lean on it.
 */
function serializeString(str: string): string {
  return JSON.stringify(str);
}

function serializeArray(arr: unknown[]): string {
  return '[' + arr.map(serializeValue).join(',') + ']';
}

function serializeObject(obj: Record<string, unknown>): string {
  // RFC 8785 sorts members by their UTF-16 code units — JS' default string sort.
  const keys = Object.keys(obj)
    .filter((k) => obj[k] !== undefined)
    .sort();
  const members = keys.map((k) => serializeString(k) + ':' + serializeValue(obj[k]));
  return '{' + members.join(',') + '}';
}
