// The gallery's coverage: every component `.` exports has an entry in ./gallery.tsx, or is
// exempt with a reason, and every golden an entry names is a case in __fixtures__
// (tooling/vitest/gallery.test-utils.ts).
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { galleryCoverageTests } from '../../../tooling/vitest/gallery.test-utils';
import { gallery } from './gallery';
import * as entry from './index';

const here = dirname(fileURLToPath(import.meta.url));

galleryCoverageTests({
  pkg: 'map',
  entry,
  gallery,
  galleryFiles: [join(here, 'gallery.tsx')],
  fixtures: join(here, '__fixtures__'),
  exempt: {
    MapProvider: 'it renders nothing of its own: <Map> provides it to the layers inside, so every map entry runs inside one',
    MapSettingsProvider: 'it renders nothing of its own: every map entry runs inside one, with fresh mock settings',
  },
  // Every component has an entry: nothing is left to fill in.
  gaps: [],
});
