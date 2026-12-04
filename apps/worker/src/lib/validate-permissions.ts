// Validation for visibility + allow-list inputs.
//
// Used by both the upload route (which accepts these as part of the upload
// payload) and the patch-meta route. Centralizing here means there's one
// place that decides what shapes are accepted and what errors look like.

import { DISCORD_ID_RE } from '@tpg-kit/import/allow-list';
import { MAX_ALLOWED_USERS } from './limits';
import type { Visibility } from '../types';

const VALID_VISIBILITIES: ReadonlySet<Visibility> = new Set(['public', 'private', 'list']);

// Discord snowflakes are 17–20 ASCII digits. Strict regex avoids us
// accidentally storing display names or random strings as "Discord IDs".
// (DISCORD_ID_RE: the allow-list rule, shared with the client, D72.)

export interface ValidatedPermissions {
  visibility?: Visibility;
  allowed_users?: string[];
}

export type PermissionValidationResult = { ok: true; data: ValidatedPermissions } | { ok: false; error: string };

/**
 * Validate the visibility / allowed_users portion of an upload or patch
 * payload. Both fields are optional — `validatePermissions({})` returns
 * `{ ok: true, data: {} }`. Set fields are checked for shape and capacity.
 */
export function validatePermissions(input: unknown): PermissionValidationResult {
  if (typeof input !== 'object' || input === null) {
    return { ok: false, error: 'expected an object' };
  }
  const obj = input as Record<string, unknown>;
  const out: ValidatedPermissions = {};

  if (obj.visibility !== undefined) {
    if (typeof obj.visibility !== 'string' || !VALID_VISIBILITIES.has(obj.visibility as Visibility)) {
      return { ok: false, error: 'visibility must be one of: public, private, list' };
    }
    out.visibility = obj.visibility as Visibility;
  }

  if (obj.allowed_users !== undefined) {
    if (!Array.isArray(obj.allowed_users)) {
      return { ok: false, error: 'allowed_users must be an array' };
    }
    if (obj.allowed_users.length > MAX_ALLOWED_USERS) {
      return {
        ok: false,
        error: `allowed_users exceeds the cap of ${MAX_ALLOWED_USERS}`,
      };
    }
    const cleaned: string[] = [];
    for (const raw of obj.allowed_users) {
      if (typeof raw !== 'string') {
        return { ok: false, error: 'allowed_users must contain only strings' };
      }
      if (!DISCORD_ID_RE.test(raw)) {
        return { ok: false, error: `invalid Discord ID: ${raw.slice(0, 30)}` };
      }
      cleaned.push(raw);
    }
    // Dedupe — multiple identical IDs in the input collapse to one.
    out.allowed_users = [...new Set(cleaned)];
  }

  return { ok: true, data: out };
}
