/**
 * Display helpers for the Games section. No PII is ever fetched or stored —
 * we render names + a deterministic initials avatar, never Discord photos
 * (see the `project_no_server_pii` rule).
 */

import type { RawPlayer } from './types';

/**
 * The display name to show for a player. Prefers the Discord display name with
 * any trailing " | clan/flair" decoration stripped, matching the clean handles
 * used elsewhere (mirrors `officialDisplayName` in lib/data/official-import.ts).
 */
export function cleanDisplayName(p: Pick<RawPlayer, 'name' | 'username' | 'discord_id'>): string {
  const raw = (p.name ?? '').trim();
  const base = raw.replace(/\s*[|｜].*$/, '').trim();
  return base || raw || p.username || p.discord_id;
}

/**
 * Normalized key for matching a player across sources (sheet rows ↔ API
 * players): lower-cased, with any trailing " | clan" / " (flair)" decoration
 * dropped. Not for display — see `cleanDisplayName`.
 */
export function normalizeName(name: string): string {
  return String(name ?? '')
    .toLowerCase()
    .replace(/\s*[|｜(].*$/, '')
    .trim();
}

/** One- or two-letter initials for the avatar chip. */
export function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return '?';
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return (words[0][0] + words[words.length - 1][0]).toUpperCase();
}

/** Format a (possibly null) round timestamp string as a short date. */
export function formatRoundDate(ts: number | null): string {
  if (!ts) return '';
  try {
    return new Date(ts).toLocaleDateString(undefined, {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    });
  } catch {
    return '';
  }
}

/** Whole-number points for compact display (e.g. "24,500"). */
export function formatPoints(n: number): string {
  return Math.round(n).toLocaleString('en-US');
}

/**
 * The 2-letter ISO country code to render a flag for, or undefined. Handles
 * subdivision codes like "US-OR" (US TPG states) by taking the parent country.
 * Feed the result to <CountryFlag code={…} /> — never emoji (broken on Windows).
 */
export function flagCode(country: string | null | undefined): string | undefined {
  if (!country) return undefined;
  const cc = country.split('-')[0];
  return /^[A-Za-z]{2}$/.test(cc) ? cc.toUpperCase() : undefined;
}
