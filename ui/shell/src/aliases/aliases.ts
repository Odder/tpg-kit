// Alias-map store — offline-first access to the redacted Discord alias map.
//
// The map ({ canonical_name, aliases }, no ids) is served by the Worker's
// auth-gated GET /aliases. We fetch it ONCE per signed-in session, cache it in
// localStorage, and do every lookup locally — so the app keeps working offline
// and we never spam the API. Two things consumers do with it:
//   • resolveHandle(name)  — an in-game name → a Discord handle (host auto-fill)
//   • myAliases()          — the signed-in user's own in-game names
//
// Privacy: this is the REDACTED map (no Discord ids), and it's only ever fetched
// with a valid token, so it never reaches an anonymous visitor.
//
// Where its parts come from (D47): the Worker is the site's API client (siteApi().community,
// @tpg-kit/client), the sign-in is ./auth's, the index is @tpg-kit/tracker's alias-index, and the
// warm-up from the cache is startAliases(), which the site install runs.

import { createSignal, flush } from 'solid-js';
import { siteApi } from '../api/site-api';
import { ensureFreshToken, isAuthenticatedNow, currentUser } from '../auth/community-auth';
import { buildAliasIndex, resolveHandle as resolveInIndex, aliasesForHandle, type AliasIndex, type RedactedAlias } from '@tpg-kit/tracker';

// The Worker's alias map, on the site's client (asked at each call: the client is the install's).
const communityBackend = { getAliases: (token: string) => siteApi().community.getAliases(token) };

const CACHE_KEY = 'tpg_alias_map';
// Refresh at most this often — the map changes rarely, and it's offline-first.
const STALE_MS = 12 * 60 * 60 * 1000;

interface CachedMap {
  version: string;
  players: RedactedAlias[];
  fetchedAt: number;
}

const [index, setIndex] = createSignal<AliasIndex | null>(null);
const [ready, setReady] = createSignal(false);

// Whether a map is loaded, as the store's own functions ask it: ready() shows a write only at
// Solid's next flush.
let loaded = false;
let loadedAt = 0;
let loadedVersion: string | null = null;
let inFlight: Promise<void> | null = null;

// Warm the index synchronously from cache at the site install, so lookups work
// immediately (and offline) before any network refresh.
export function startAliases(): void {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    if (!raw) return;
    const c = JSON.parse(raw) as CachedMap;
    if (Array.isArray(c.players)) {
      setIndex(buildAliasIndex(c.players));
      setReady(true);
      loaded = true;
      loadedAt = c.fetchedAt ?? 0;
      loadedVersion = c.version ?? null;
      // The cached map is the store's first value, not a change: flushed, so lookups work from here.
      flush();
    }
  } catch {}
}

/** Reactive: the built alias index, or null until it's loaded. */
export const aliasIndex = index;
/** Reactive: whether the alias map is loaded and lookups will work. */
export const aliasMapReady = ready;

/**
 * Ensure the alias map is available (offline-first): keeps the cached copy, and
 * refreshes from the Worker only when signed in and the cache is missing/stale.
 * Safe to call repeatedly — concurrent calls share one request.
 */
export async function ensureAliasMap(): Promise<void> {
  // Asked plainly, as it is now: this is a call, made from handlers and from effects' second halves
  // alike (where nothing tracks a signal) and straight after a sign-in (where the signal is a flush
  // behind), not something that renders.
  if (!isAuthenticatedNow()) return;
  if (inFlight) return inFlight;
  if (loaded && Date.now() - loadedAt < STALE_MS) return; // fresh enough

  inFlight = (async () => {
    try {
      const token = await ensureFreshToken();
      if (!token) return;
      const payload = await communityBackend.getAliases(token);
      if (!payload || !Array.isArray(payload.players)) return;
      // Skip the rebuild if the server's version matches what we already have.
      if (payload.version && payload.version === loadedVersion && loaded) {
        loadedAt = Date.now();
      } else {
        setIndex(buildAliasIndex(payload.players));
        setReady(true);
        loaded = true;
        loadedAt = Date.now();
        loadedVersion = payload.version ?? null;
      }
      try {
        const cache: CachedMap = { version: payload.version, players: payload.players, fetchedAt: loadedAt };
        localStorage.setItem(CACHE_KEY, JSON.stringify(cache));
      } catch {}
    } catch {
      // Offline / transient — keep whatever cache we have.
    } finally {
      inFlight = null;
    }
  })();
  return inFlight;
}

/** Drop the cached map (used on sign-out). */
export function clearAliasMap(): void {
  setIndex(null);
  setReady(false);
  loaded = false;
  loadedAt = 0;
  loadedVersion = null;
  try {
    localStorage.removeItem(CACHE_KEY);
  } catch {}
}

/** Resolve an in-game name to a Discord handle — unambiguous matches only. */
export function resolveHandle(name: string): string | null {
  const idx = index();
  return idx ? resolveInIndex(idx, name) : null;
}

/** The signed-in user's in-game aliases, matched by their Discord username. */
export function myAliases(): string[] {
  const idx = index();
  const username = currentUser()?.username;
  return idx && username ? aliasesForHandle(idx, username) : [];
}

/**
 * Every alias for the person a given name belongs to. Resolves the name to its
 * Discord canonical — whether the name is the handle itself or one of the
 * aliases — and returns all spellings. Empty when the name isn't in the map (or
 * the map hasn't loaded / user is signed out). Lets a CSV named ".player-a" be
 * found by searching "player-a-alt", and vice versa.
 */
export function aliasesFor(name: string): string[] {
  const idx = index();
  if (!idx || !name.trim()) return [];
  const handle = resolveInIndex(idx, name) ?? name.trim().toLowerCase();
  return aliasesForHandle(idx, handle);
}

/**
 * Every name a person is searchable by: their display name, their Discord
 * username (the alias map's canonical key — resolved from when present), and all
 * their aliases. Deduped case-insensitively, display name first. Prefers the
 * username for alias resolution since that's exactly the map's canonical.
 */
export function allNamesFor(displayName: string, username?: string | null): string[] {
  const source = username?.trim() ? username : displayName;
  const raw = [displayName, ...(username?.trim() ? [username] : []), ...aliasesFor(source)];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const n of raw) {
    const k = n.trim().toLowerCase();
    if (!k || seen.has(k)) continue;
    seen.add(k);
    out.push(n);
  }
  return out;
}
