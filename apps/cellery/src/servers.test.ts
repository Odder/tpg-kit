// The site's servers (servers.ts, D49) through @tpg-kit/base's registry: the tests that check the real
// list rather than the lookups, held for the site's data (the lookups' own tests are base's
// server-registry.test.ts). They pin four guild ids with their labels, and two full option texts.
// Real server data lives only in servers.ts (D18, D49), so here each pin is the SHA-256 of
// `<id> <label>` and `<id> <option text>`.
import { createHash } from 'node:crypto';
import { createServerRegistry } from '@tpg-kit/base';
import { describe, expect, it } from 'vitest';
import { TPG_SERVERS as SERVERS } from './servers';

const sha = (text: string) => createHash('sha256').update(text).digest('hex');
const { servers: TPG_SERVERS, resolveServer, serverById, serverOptionText } = createServerRegistry(SERVERS);

/** The four pinned servers by guild id, in order. */
const PINNED = [
  '743c3413685e007e18691a07b859379765265e4be835f5b8d86f4b65567b9da5',
  '3d64fafe459b5a27f9b384fdb3d88b5066fdfe230039518ca6d9bfd5dc0e27f9',
  '94abeec509fdff719ce70e99091a2de6d33dc2430d2ee3729084d29c5d6c975d',
  '31f320d868ec27a8a89a2ee96f0035d0b5c22092d2f9b23613b8f6eb81be4886',
];
/** The two pinned option texts, with their servers' ids. */
const PINNED_OPTIONS = ['36bc137ed4e62e679a0b89038b68c385f10fccb96b79260de663963a6ac053b8', '78418a5294c1e47e8c1e0fe2b8500fc61db03ef2715e85f21465a3d19095e63e'];

describe("the site's server registry", () => {
  it('knows the four pinned servers, by guild id, with their labels', () => {
    const known = new Map(TPG_SERVERS.map((s) => [sha(`${s.id} ${serverById(s.id)?.label}`), s.id]));
    expect(PINNED.map((pin) => known.has(pin))).toEqual([true, true, true, true]);
  });

  it('has no duplicate ids, labels or aliases', () => {
    const ids = TPG_SERVERS.map((s) => s.id);
    const labels = TPG_SERVERS.map((s) => s.label.toLowerCase());
    const aliases = TPG_SERVERS.flatMap((s) => s.aliases);
    expect(new Set(ids).size).toBe(ids.length);
    expect(new Set(labels).size).toBe(labels.length);
    expect(new Set(aliases).size).toBe(aliases.length);
  });

  it('resolves every server from its own label and aliases', () => {
    for (const server of TPG_SERVERS) {
      expect(resolveServer(server.label)?.id).toBe(server.id);
      for (const alias of server.aliases) {
        expect(resolveServer(alias)?.id).toBe(server.id);
      }
    }
  });

  it('lower-cases every alias so lookup can match', () => {
    for (const server of TPG_SERVERS) {
      for (const alias of server.aliases) {
        expect(alias).toBe(alias.toLowerCase());
      }
    }
  });

  it('pairs the label with the full server name when we know it, for the two pinned', () => {
    const options = new Set(TPG_SERVERS.map((s) => sha(`${s.id} ${serverOptionText(serverById(s.id)!)}`)));
    expect(PINNED_OPTIONS.map((pin) => options.has(pin))).toEqual([true, true]);
  });

  it('lists five servers, each with a guild id', () => {
    expect(TPG_SERVERS).toBe(SERVERS);
    expect(TPG_SERVERS.length).toBe(5);
    for (const s of TPG_SERVERS) expect(s.id).toMatch(/^\d{17,20}$/);
  });
});
