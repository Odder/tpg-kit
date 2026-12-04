// The engine against its recording: every section of golden.test-utils.ts's cases, case for case,
// bit for bit (that file says how the digests were made).
import { afterAll, beforeAll, describe, it } from 'vitest';
import { explorerSections, pinDefaultLocale } from './golden.test-utils';
import { digestGoldens } from '../../../tooling/vitest/digests.test-utils';

// Before the engine loads: table.ts builds its collator when it's imported.
const unpin = pinDefaultLocale();
const X = await import('./index');

/** The fixture's GOLDEN: section → "<cases> <digest>", the recording. */
const golden = digestGoldens(import.meta.url);

let got: Record<string, string> = {};
beforeAll(async () => {
  got = await explorerSections(X);
});
afterAll(() => unpin());

describe('the explorer engine, against its recording', () => {
  it('covers every recorded section', () => {
    golden.check(got, 'GOLDEN');
  });
  for (const section of Object.keys(golden.pinned<Record<string, string>>('GOLDEN') ?? {})) {
    it(section, () => {
      golden.check(got[section], 'GOLDEN', section);
    });
  }
});
