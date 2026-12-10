// The gallery's coverage: every component `.` exports has an entry in ./gallery.tsx, or is
// exempt with a reason, and every golden an entry names is a case in __fixtures__
// (tooling/vitest/gallery.test-utils.ts). The frame's components the package doesn't export (Nav,
// UserChip, AuthCallback, ShortRedirect) need entries too: they're on
// `unexported`, so an entry covers them by name like the exported ones. So are the frame's three
// notices: the storage's (StorageNotice), a page's error (PageError) and the frame's own (FrameError).
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { galleryCoverageTests } from '../../../tooling/vitest/gallery.test-utils';
import { AuthCallback } from './frame/AuthCallback';
import { Nav } from './frame/Nav';
import { FrameError, PageError } from './frame/PageError';
import { ShortRedirect } from './frame/ShortRedirect';
import { StorageNotice } from './frame/StorageNotice';
import { UserChip } from './frame/UserChip';
import { gallery } from './gallery';
import * as entry from './index';

const here = dirname(fileURLToPath(import.meta.url));

/** The frame's components the shell doesn't export: these seven, pinned below, so none can leave quietly. */
const UNEXPORTED = { AuthCallback, FrameError, Nav, PageError, ShortRedirect, StorageNotice, UserChip };

galleryCoverageTests({
  pkg: 'shell',
  entry,
  gallery,
  galleryFiles: [join(here, 'gallery.tsx')],
  fixtures: join(here, '__fixtures__'),
  unexported: UNEXPORTED,
  exempt: {
    ShellApp: 'the gallery itself runs inside it: every gallery page is a page of a ShellApp',
  },
  // Every component has an entry, the seven unexported ones too: nothing is left to fill in.
  gaps: [],
});

describe('the frame components the shell does not export', () => {
  // Nav, UserChip, AuthCallback, ShortRedirect, StorageNotice, PageError and FrameError get entries.
  // Taking one off `unexported` (and off the gaps) would let it go without one, so the list is pinned.
  it('are exactly Nav, UserChip, AuthCallback, ShortRedirect, StorageNotice, PageError and FrameError', () => {
    expect(Object.keys(UNEXPORTED).sort()).toEqual(['AuthCallback', 'FrameError', 'Nav', 'PageError', 'ShortRedirect', 'StorageNotice', 'UserChip']);
  });
});
