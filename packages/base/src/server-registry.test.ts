import { describe, it, expect } from 'vitest';
import { createServerRegistry, type TpgServer } from './server-registry';

// Synthetic servers in the shape of the real list (D24, D49): four with a short label, a full
// name and lower-cased aliases (some with a space), and one with a long label and no name. The
// ids are a synthetic series. The real list is the site's, and so are the tests that check it
// rather than the lookups (apps/cellery/src/servers.test.ts): its guild ids, no duplicate ids,
// labels or aliases, and lower-cased aliases. See the README.
const AB = '100000000000000001';
const CD = '100000000000000002';
const EF = '100000000000000003';
const GHI = '100000000000000004';
const EXAMPLE_CORD = '100000000000000005';

const SERVERS: TpgServer[] = [
  { id: AB, label: 'AB', name: 'Example Server (ABcord)', aliases: ['abcord', 'ab cord'] },
  { id: CD, label: 'CD', name: 'Example Second Server', aliases: ['cdland', 'cd tpg'] },
  { id: EF, label: 'EF', name: 'Example Third Server', aliases: ['eftpg', 'ef tpg'] },
  { id: GHI, label: 'GHI', name: 'Example Language Server', aliases: ['ghi cord'] },
  { id: EXAMPLE_CORD, label: 'Example Cord', aliases: ['example cord server'] },
];

const registry = createServerRegistry(SERVERS);
const { servers: TPG_SERVERS, resolveServer, serverById, serverLabel, serverOptionText } = registry;

describe('TPG server registry', () => {
  it('returns the list it was given', () => {
    expect(registry.servers).toBe(SERVERS);
  });

  it('resolves every server from its own label and aliases', () => {
    for (const server of TPG_SERVERS) {
      expect(resolveServer(server.label)?.id).toBe(server.id);
      for (const alias of server.aliases) {
        expect(resolveServer(alias)?.id).toBe(server.id);
      }
    }
  });

  it('resolves labels case-insensitively and ignores surrounding space', () => {
    expect(resolveServer('  cd  ')?.id).toBe(CD);
    expect(resolveServer('Ef')?.id).toBe(EF);
    expect(resolveServer('ABCORD')?.id).toBe(AB);
    expect(resolveServer('ghi')?.id).toBe(GHI);
  });

  it('resolves a raw guild id as well as a label', () => {
    expect(resolveServer(CD)?.label).toBe('CD');
  });

  it('returns undefined for blanks and unknown servers', () => {
    expect(resolveServer(null)).toBeUndefined();
    expect(resolveServer(undefined)).toBeUndefined();
    expect(resolveServer('   ')).toBeUndefined();
    expect(resolveServer('Some Other Cord')).toBeUndefined();
    expect(resolveServer('100000000000000006')).toBeUndefined();
  });

  describe('serverLabel', () => {
    it('normalizes known aliases and ids to the canonical label', () => {
      expect(serverLabel('abcord')).toBe('AB');
      expect(serverLabel(AB)).toBe('AB');
      expect(serverLabel('cdland')).toBe('CD');
      expect(serverLabel('eftpg')).toBe('EF');
    });

    it('passes unknown values through trimmed rather than dropping them', () => {
      expect(serverLabel('  Some Other Cord ')).toBe('Some Other Cord');
    });

    it('is undefined for blank input', () => {
      expect(serverLabel('')).toBeUndefined();
      expect(serverLabel('   ')).toBeUndefined();
      expect(serverLabel(null)).toBeUndefined();
    });

    it('is idempotent — normalizing twice changes nothing', () => {
      for (const value of ['abcord', CD, 'eftpg', 'Some Other Cord']) {
        expect(serverLabel(serverLabel(value))).toBe(serverLabel(value));
      }
    });
  });

  describe('serverOptionText', () => {
    it('pairs the label with the full server name when we know it', () => {
      expect(serverOptionText(serverById(AB)!)).toBe('AB — Example Server (ABcord)');
      expect(serverOptionText(serverById(GHI)!)).toBe('GHI — Example Language Server');
    });

    it('falls back to the bare label when there is no name', () => {
      expect(serverOptionText({ id: 'x', label: 'EF', aliases: [] })).toBe('EF');
    });
  });
});
