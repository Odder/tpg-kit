import { describe, expect, it } from 'vitest';
import type { CommunityCsvMeta } from '../types';
import { stripPrivateFields } from './permissions';

// A CSV's server tag is that server's business: only its members (and the
// owner) are served it.

const DGG = 'guild-b';
const CG = 'guild-a';

const csv = {
  schema_version: 1,
  discord_id: 'owner',
  display_name: 'Owner',
  display_name_source: 'discord_username',
  point_count: 1,
  countries: [],
  country_count: 0,
  continents: [],
  continent_count: 0,
  last_updated_ms: 0,
  visibility: 'list',
  allowed_users: ['friend'],
  server: DGG,
} satisfies CommunityCsvMeta;

describe('stripPrivateFields', () => {
  it("shows the tag to the server's members, never the allow list", () => {
    const out = stripPrivateFields(csv, 'friend', new Set([DGG]));
    expect(out.server).toBe(DGG);
    expect(out.allowed_users).toBeUndefined();
  });

  it('hides the tag from everyone else, signed in or not', () => {
    expect(stripPrivateFields(csv, 'friend', new Set([CG])).server).toBeUndefined();
    expect(stripPrivateFields(csv, 'friend', null).server).toBeUndefined();
    expect(stripPrivateFields(csv, null, null).server).toBeUndefined();
  });

  it('leaves the owner their own CSV whole', () => {
    expect(stripPrivateFields(csv, 'owner', null)).toEqual(csv);
  });
});
