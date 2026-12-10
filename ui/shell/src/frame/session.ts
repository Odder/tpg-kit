// The session as the frame shows it: the user chip and its menu, the drawer's sign-in row, and the
// nav's entries that need a sign-in. The names are the sign-in store's (../auth/community-auth), and
// each one answers with the session as it is, not as the page last showed it.
//
// Solid holds a write back while a request on screen that reads it is asking again (docs/solid.md,
// "held"), so that a page shows its new data and what it was asked for together. A page whose request
// follows the session, under a <Loading> without `on`, would hold a sign-out that way: read plainly,
// the chip would go on showing who was signed in, with an open menu, until the page's request came
// back, and for good if it never did. The frame isn't part of that page: who is signed in shows now.
// `latest()` is Solid's read of a value that is on its way, and it is tracked like any other read.
//
// Only the frame reads through here. A page reads the store, and waits with its own data. So does the
// sign-in gate (RequireAuth.tsx), which is the page's: it opens with the page's own reads of who is
// signed in, never ahead of them. It needs no more to close at once: the write that signs out takes
// the page from under the gate, so the page never asks again and there is nothing to hold.

import { latest } from 'solid-js';
import * as auth from '../auth/community-auth';

export const authState = () => latest(auth.authState);
export const isAuthenticated = () => latest(auth.isAuthenticated);
export const currentUser = () => latest(auth.currentUser);
export const authError = () => latest(auth.authError);
export const hasGuildData = () => latest(auth.hasGuildData);
export const needsGuildReconnect = () => latest(auth.needsGuildReconnect);
export const guildsRefreshing = () => latest(auth.guildsRefreshing);
export const myTpgServers = () => latest(auth.myTpgServers);
