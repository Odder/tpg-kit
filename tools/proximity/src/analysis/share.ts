/**
 * Analysis share links — the page's own compact URL state (?s=…).
 *
 * Deliberately separate from the production url-state module: the lab state
 * (scoring mode + members-shaped roster) doesn't fit its flat player schema,
 * and the lab must never write production stores. Members with a source ref
 * travel BY REFERENCE (discord/community id — compact, resolved on import);
 * pasted/CSV members embed slim points. The payload is versioned JSON,
 * base64url-encoded (unicode-safe).
 */
import type { TargetMode } from '@tpg-kit/geo';

export interface ShareMemberRef {
  n: string;
  /** Tracker player (discord id) — points resolved on import. */
  u?: string;
  /** Community CSV (uploader id) — resolved on import. */
  c?: string;
  /** Inline slim points [lat, lng, description?] — 5dp. */
  p?: [number, number, string?][];
  /** 0 = benched. Omitted = enabled. */
  e?: 0;
}

export interface ShareCompetitor {
  n: string;
  m: ShareMemberRef[];
}

/** Round provenance in a link. `lv: 1` = "the game's CURRENT round when the
 *  link is opened" — that's what makes a shared game link long-lived. */
export type ShareProvenance = { k: 'api'; g: number; n?: string; s?: number; r?: number; lv?: 1 } | { k: 'board'; b: string; i?: number; lv?: 1 };

export interface LabShareState {
  v: 1;
  mode: 'closest' | 'midpoint';
  tm: TargetMode;
  cr: number;
  targets: { i: string; l?: string }[];
  roster: ShareCompetitor[];
  prov?: ShareProvenance;
}

function toBase64Url(json: string): string {
  const bytes = new TextEncoder().encode(json);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(s: string): string {
  const b64 = s.replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
  const bytes = Uint8Array.from(bin, (ch) => ch.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

export function encodeLabState(state: LabShareState): string {
  return toBase64Url(JSON.stringify(state));
}

export function decodeLabState(param: string): LabShareState | null {
  try {
    const data = JSON.parse(fromBase64Url(param));
    if (data?.v !== 1) return null;
    if (data.mode !== 'closest' && data.mode !== 'midpoint') return null;
    if (!Array.isArray(data.targets) || !Array.isArray(data.roster)) return null;
    return data as LabShareState;
  } catch {
    return null;
  }
}

export function labShareUrl(state: LabShareState): string {
  return `${window.location.origin}/analysis/proximity?s=${encodeLabState(state)}`;
}
