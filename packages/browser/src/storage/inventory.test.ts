// The inventory's one change: the rules come in (scanStorage(rules)). The first rule that matches
// a key wins, a key no rule matches is "Other", and the categories come largest first.
import { afterEach, describe, expect, it } from 'vitest';
import { clearPlatform, installLocal } from '../golden.test-utils';
import { scanStorage, type StorageRule } from './inventory';

afterEach(() => clearPlatform());

const rule = (id: string, test: (k: string) => boolean, reclaimable = false): StorageRule => ({
  id,
  label: id.toUpperCase(),
  description: `about ${id}`,
  reclaimable,
  test,
});

describe('scanStorage(rules)', () => {
  it('files each key under the first rule that matches, in the order given', () => {
    const storage = installLocal();
    storage.setItem('tpg_a_mock', 'xx');
    storage.setItem('tpg_a', 'x');
    storage.setItem('stray', '');
    const mock = rule('mock', (k) => k.endsWith('_mock'), true);
    const a = rule('a', (k) => k.startsWith('tpg_a'));
    expect(scanStorage([mock, a]).categories.map((c) => [c.id, c.keys.map((k) => k.key)])).toEqual([
      ['mock', ['tpg_a_mock']],
      ['a', ['tpg_a']],
      ['other', ['stray']],
    ]);
    expect(scanStorage([a, mock]).categories.map((c) => [c.id, c.keys.map((k) => k.key)])).toEqual([
      ['a', ['tpg_a_mock', 'tpg_a']],
      ['other', ['stray']],
    ]);
  });

  it('with no rules, everything is "Other", with its standard description', () => {
    const storage = installLocal();
    storage.setItem('tpg_settings', '{}');
    expect(scanStorage([])).toEqual({
      totalBytes: 28,
      approxQuotaBytes: 5_242_880,
      categories: [
        {
          id: 'other',
          label: 'Other',
          description: 'Anything not recognised above. Inspect individual keys before clearing.',
          reclaimable: false,
          bytes: 28,
          keys: [{ key: 'tpg_settings', bytes: 28 }],
        },
      ],
    });
  });

  it("takes a rule's label, description and reclaimable flag into its category", () => {
    const storage = installLocal();
    storage.setItem('k', 'v');
    expect(scanStorage([rule('k', () => true, true)]).categories[0]).toMatchObject({ id: 'k', label: 'K', description: 'about k', reclaimable: true });
  });
});
