// The context file matches the recording, byte for byte. The maximal and minimal contexts, 40
// seeded random ones (bot posts with mentions, odd strings, partial settings), an import of each,
// hand-edited and older files, and raw YAML structures digest to the recorded values
// (golden.test-utils.ts). The cloud backup hashes this text, so a change here would mark every
// backup dirty.

import { describe, it } from 'vitest';
import { contextFileDigests } from './golden.test-utils';
import * as scoring from './index';
import { digestGoldens } from '../../../tooling/vitest/digests.test-utils';

const golden = digestGoldens(import.meta.url);

describe('the context file matches the recording', () => {
  const got = contextFileDigests(scoring);

  it('runs every pinned case', () => {
    golden.keys(Object.keys(got), 'PINNED');
  });

  it.each(Object.keys(got))('%s', (name) => {
    golden.check(got[name], 'PINNED', name);
  });
});
