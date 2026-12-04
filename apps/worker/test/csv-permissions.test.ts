// Who sees a community CSV (lib/permissions.ts: public, list, private) and what an allow list may
// hold (lib/validate-permissions.ts, on the allow-list rule the Worker shares with the client, D72).
// The routes apply these; the contract suite runs them through the routes.
import { DISCORD_ID_RE as SHARED_RE, MAX_ALLOWED_USERS as SHARED_MAX } from '@tpg-kit/import/allow-list';
import { describe, expect, it } from 'vitest';
import { MAX_ALLOWED_USERS } from '../src/lib/limits';
import { canAccessCsv, isPublic } from '../src/lib/permissions';
import { validatePermissions } from '../src/lib/validate-permissions';
import type { CommunityCsvMeta, Visibility } from '../src/types';

const OWNER = '100000000000000001';
const FRIEND = '100000000000000002';
const STRANGER = '100000000000000003';

const meta = (visibility: Visibility | undefined, allowed_users?: string[]): CommunityCsvMeta => ({
  schema_version: 1,
  discord_id: OWNER,
  display_name: 'Player A',
  display_name_source: 'discord_global',
  point_count: 1,
  countries: [],
  country_count: 0,
  continents: [],
  continent_count: 0,
  last_updated_ms: 0,
  ...(visibility === undefined ? {} : { visibility }),
  ...(allowed_users ? { allowed_users } : {}),
});

describe('canAccessCsv', () => {
  const who = [null, OWNER, FRIEND, STRANGER] as const;
  const sees = (m: CommunityCsvMeta) => who.map((id) => canAccessCsv(m, id));

  it('public, and a meta from before permissions existed: anyone, signed out too', () => {
    expect(sees(meta('public'))).toEqual([true, true, true, true]);
    expect(sees(meta(undefined))).toEqual([true, true, true, true]);
    expect([isPublic(meta(undefined)), isPublic(meta('list')), isPublic(meta('private'))]).toEqual([true, false, false]);
  });

  it('list: its owner and who is on the list, nobody else', () => {
    expect(sees(meta('list', [FRIEND]))).toEqual([false, true, true, false]);
    expect(sees(meta('list'))).toEqual([false, true, false, false]);
  });

  it('private: its owner alone, even with an allow list left in it', () => {
    expect(sees(meta('private', [FRIEND]))).toEqual([false, true, false, false]);
  });
});

describe('validatePermissions: the allow-list rule', () => {
  /** n distinct snowflakes, made at run time. */
  const ids = (n: number) => Array.from({ length: n }, (_, i) => `1${String(i + 1).padStart(17, '0')}`);

  it('is the shared one', () => {
    expect(MAX_ALLOWED_USERS).toBe(SHARED_MAX);
    expect(SHARED_MAX).toBe(50);
    expect(SHARED_RE.source).toBe('^\\d{17,20}$');
  });

  it('takes Discord ids of 17 to 20 digits, and nothing else', () => {
    expect(validatePermissions({ allowed_users: ['1'.repeat(17), '9'.repeat(20)] })).toEqual({
      ok: true,
      data: { allowed_users: ['1'.repeat(17), '9'.repeat(20)] },
    });
    for (const bad of ['1'.repeat(16), '1'.repeat(21), 'player-b', ` ${FRIEND}`, '']) {
      expect(validatePermissions({ allowed_users: [bad] })).toEqual({ ok: false, error: `invalid Discord ID: ${bad.slice(0, 30)}` });
    }
    expect(validatePermissions({ allowed_users: [42] })).toEqual({ ok: false, error: 'allowed_users must contain only strings' });
    expect(validatePermissions({ allowed_users: FRIEND })).toEqual({ ok: false, error: 'allowed_users must be an array' });
  });

  it('holds at most 50, counted before duplicates collapse', () => {
    expect(validatePermissions({ allowed_users: ids(50) })).toMatchObject({ ok: true });
    expect(validatePermissions({ allowed_users: ids(51) })).toEqual({ ok: false, error: 'allowed_users exceeds the cap of 50' });
    expect(validatePermissions({ allowed_users: [FRIEND, FRIEND, OWNER] })).toEqual({ ok: true, data: { allowed_users: [FRIEND, OWNER] } });
  });

  it('takes the three visibilities, either field left out, and only an object', () => {
    for (const v of ['public', 'private', 'list'] as const) expect(validatePermissions({ visibility: v })).toEqual({ ok: true, data: { visibility: v } });
    expect(validatePermissions({ visibility: 'friends' })).toEqual({ ok: false, error: 'visibility must be one of: public, private, list' });
    expect(validatePermissions({})).toEqual({ ok: true, data: {} });
    expect(validatePermissions(null)).toEqual({ ok: false, error: 'expected an object' });
  });
});
