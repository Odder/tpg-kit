// The frame's components as a Kit (frame.cases.test-utils.tsx), on the site a test file installs
// (frame.site.test-utils.tsx): the shell's own sign-in, @tpg-kit/solid's page share, and the test
// site's host backup line.
import { usePageShare } from '@tpg-kit/solid';
import { authState, handleCallback, logout } from '../auth/community-auth';
import { AuthCallback } from './AuthCallback';
import type { Kit } from './frame.cases.test-utils';
import { setBackupStatus, setLastBackupAt } from './frame.site.test-utils';
import { Nav } from './Nav';
import { FrameError, PageError } from './PageError';
import { AuthGate, RequireAuth } from './RequireAuth';
import { ShortRedirect } from './ShortRedirect';
import { StorageNotice } from './StorageNotice';
import { UserChip } from './UserChip';

export const kit: Kit = {
  Nav,
  UserChip,
  RequireAuth,
  AuthGate,
  AuthCallback,
  ShortRedirect,
  StorageNotice,
  PageError,
  FrameError,
  usePageShare,
  auth: { authState, handleCallback, logout },
  backup: { setStatus: setBackupStatus, setAt: setLastBackupAt },
};
