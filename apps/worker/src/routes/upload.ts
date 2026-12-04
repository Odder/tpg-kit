// PUT /csvs/me — publish or replace the authenticated user's CSV.
//
// Auth-required. The path is `/me` (not `/:id`) on purpose: the upload
// target is implied by the Bearer token, never by URL parameter, so a user
// can't accidentally (or maliciously) write to someone else's slot.
//
// This handler is the trust boundary. Even though the SPA already canonicalizes
// and validates, the Worker re-runs the entire pipeline because anything sent
// from a browser is untrusted by definition.

import { extractBearer, validateBearer } from '../lib/auth';
import { resolveDisplayName } from '../lib/display-name';
import { buildCanonicalCsv, CanonicalCsvError } from '../lib/canonicalize';
import { MAX_BYTES, MAX_ROWS, MIN_UPLOAD_INTERVAL_MS } from '../lib/limits';
import { validatePermissions } from '../lib/validate-permissions';
import type { CommunityCsvMeta, CommunityUploadPayload, Env, Visibility } from '../types';

const MAX_COUNTRIES = 250;
const MAX_CONTINENTS = 7;

export async function handleUploadCsv(request: Request, env: Env): Promise<Response> {
  const auth = await validateBearer(extractBearer(request));
  if (!auth) {
    return new Response('Unauthorized', { status: 401 });
  }

  // Per-user rate limit. Read the existing meta file (if any) and bounce
  // requests that come in too fast. One extra R2 read per upload is cheap
  // and avoids a separate KV/D1 store. Best-effort: if the read fails for
  // any reason we let the upload through rather than refusing real users
  // because of an internal blip.
  // The previous meta also carries the owner's sharing choices, which a
  // content replace must keep (see below).
  let prevMeta: CommunityCsvMeta | null = null;
  try {
    const existing = await env.CSV_BUCKET.get(`csvs/${auth.discord_id}.meta.json`);
    if (existing) {
      prevMeta = (await existing.json()) as CommunityCsvMeta;
      const elapsed = Date.now() - prevMeta.last_updated_ms;
      if (elapsed >= 0 && elapsed < MIN_UPLOAD_INTERVAL_MS) {
        const retryAfterSec = Math.max(1, Math.ceil((MIN_UPLOAD_INTERVAL_MS - elapsed) / 1000));
        return new Response('Too many uploads — slow down', {
          status: 429,
          headers: { 'Retry-After': String(retryAfterSec) },
        });
      }
    }
  } catch (e) {
    console.warn('[upload] rate-limit check failed:', e);
  }

  // Body parsing — guard against oversize / malformed JSON.
  let payload: CommunityUploadPayload;
  try {
    payload = (await request.json()) as CommunityUploadPayload;
  } catch {
    return new Response('Invalid JSON body', { status: 400 });
  }

  if (typeof payload?.csv !== 'string') {
    return new Response('Missing "csv" field', { status: 400 });
  }
  if (typeof payload?.point_count !== 'number' || payload.point_count < 0) {
    return new Response('Invalid "point_count"', { status: 400 });
  }
  if (!Array.isArray(payload?.countries) || !Array.isArray(payload?.continents)) {
    return new Response('Invalid stats arrays', { status: 400 });
  }

  // Visibility / allow-list — both optional, validated server-side.
  // Default visibility is 'public' (matches the original feature intent).
  const permissionsCheck = validatePermissions(payload);
  if (!permissionsCheck.ok) {
    return new Response(permissionsCheck.error, { status: 400 });
  }
  // A replace that doesn't mention sharing KEEPS the owner's choice. Building
  // the meta fresh used to reset every re-upload (manual replace, live sync)
  // to public and drop the server tag — a private CSV went public the moment
  // its owner updated it. Only an explicit visibility in the payload changes it.
  const explicit = permissionsCheck.data.visibility !== undefined;
  const visibility: Visibility = explicit ? permissionsCheck.data.visibility! : (prevMeta?.visibility ?? 'public');
  // Allow list only meaningful for 'list' visibility — drop it otherwise to
  // keep the persisted state internally consistent.
  const allowedUsers = visibility !== 'list' ? undefined : explicit ? permissionsCheck.data.allowed_users : prevMeta?.allowed_users;

  // Re-canonicalize. This re-validates lat/lng, sanitizes cells, normalizes
  // line endings — independent of whatever the client sent.
  let canonical;
  try {
    canonical = buildCanonicalCsv(payload.csv);
  } catch (err) {
    if (err instanceof CanonicalCsvError) {
      return new Response(`Invalid CSV: ${err.message}`, { status: 400 });
    }
    throw err;
  }

  // Enforce hard limits on the canonical form (which is what we'll store).
  const canonicalBytes = new TextEncoder().encode(canonical.canonicalCsv).length;
  if (canonicalBytes > MAX_BYTES) {
    return new Response(`Canonical CSV is ${canonicalBytes} bytes; limit is ${MAX_BYTES}`, { status: 413 });
  }
  if (canonical.rowCount > MAX_ROWS) {
    return new Response(`Canonical CSV has ${canonical.rowCount} rows; limit is ${MAX_ROWS}`, { status: 413 });
  }

  // Sanity-cap the stats arrays the client sent. We trust the values
  // (vanity at worst, no security impact), but we don't want a malicious
  // client to push a 10MB country list and bloat the meta file.
  const countries = sanitizeCodeList(payload.countries, MAX_COUNTRIES);
  const continents = sanitizeCodeList(payload.continents, MAX_CONTINENTS);

  // Resolve display name server-side so it can't be spoofed by the client.
  const display = await resolveDisplayName(auth);

  const meta: CommunityCsvMeta = {
    schema_version: 1,
    discord_id: auth.discord_id,
    display_name: display.name,
    display_name_source: display.source,
    username: auth.username,
    point_count: canonical.rowCount,
    countries,
    country_count: countries.length,
    continents,
    continent_count: continents.length,
    last_updated_ms: Date.now(),
    visibility,
    ...(allowedUsers !== undefined && { allowed_users: allowedUsers }),
    // Set by PATCH only; uploads carry it over untouched.
    ...(prevMeta?.server && { server: prevMeta.server }),
  };

  // Write both objects in parallel. R2 puts are durable on resolve; if one
  // fails the other has already happened — accept the risk for v1, the
  // worst case is a stale meta or a CSV without a meta, both of which the
  // SPA tolerates (the list endpoint just skips entries it can't read).
  await Promise.all([
    env.CSV_BUCKET.put(`csvs/${auth.discord_id}.csv`, canonical.canonicalCsv, {
      httpMetadata: { contentType: 'text/csv; charset=utf-8' },
    }),
    env.CSV_BUCKET.put(`csvs/${auth.discord_id}.meta.json`, JSON.stringify(meta), {
      httpMetadata: { contentType: 'application/json' },
    }),
  ]);

  return new Response(JSON.stringify(meta), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
}

/** Dedupe + uppercase + length-cap a code list. */
function sanitizeCodeList(input: unknown[], maxLen: number): string[] {
  const out = new Set<string>();
  for (const raw of input) {
    if (typeof raw !== 'string') continue;
    const cleaned = raw.trim().toUpperCase().slice(0, 8);
    if (cleaned.length === 0) continue;
    out.add(cleaned);
    if (out.size >= maxLen) break;
  }
  return [...out].sort();
}
