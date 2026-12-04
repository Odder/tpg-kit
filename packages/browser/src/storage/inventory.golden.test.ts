// Equivalence with the recording (golden.test-utils.ts says how the digests were taken):
// scanStorage, handed the RULES list (storage-rules.test-utils.ts), reports every corpus as recorded,
// and clearKeys and formatBytes give the recorded results.
import { describe, it } from 'vitest';
import { digest } from '../golden.test-utils';
import { clearKeys, formatBytes, scanStorage } from './inventory';
import { INVENTORY_SEEDS, formatBytesCase, inventoryCase, type InventoryModule } from './inventory.golden.test-utils';
import { RULES } from './storage-rules.test-utils';
import { digestGoldens } from '../../../../tooling/vitest/digests.test-utils';

const mod: InventoryModule = { scan: () => scanStorage(RULES), clearKeys, formatBytes };

const golden = digestGoldens(import.meta.url);

describe('inventory matches the recording', () => {
  it(`reports and clears ${INVENTORY_SEEDS.length} corpora the same way`, () => {
    golden.check(
      INVENTORY_SEEDS.map((seed) => digest(inventoryCase(mod, seed))),
      'CORPORA',
    );
  });

  it('formats sizes the same way', () => {
    golden.check(digest(formatBytesCase(mod)), 'FORMAT_BYTES');
  });
});
