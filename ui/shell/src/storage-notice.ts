// Whether the browser's storage has refused a call this session, and whether the person has put the
// frame's notice about it away (frame/StorageNotice.tsx, which ShellApp's frame shows). The platform reports here (platform.ts gives
// @tpg-kit/ui this store's reportStorageFailure as its onStorageError): the first failure is enough,
// and later ones change nothing. Both are kept in memory only, since storage is what's broken.

import type { UiStorageFailure } from '@tpg-kit/ui';
import { createSignal } from 'solid-js';

// ownedWrite: the storage reports from wherever it was called, and Card and CollapsibleSidebar read
// theirs while they mount, inside a component's body. The signal is this store's own state over the
// browser's storage, which is outside Solid.
const [failed, setFailed] = createSignal(false, { ownedWrite: true });
const [dismissed, setDismissed] = createSignal(false);

/** The platform's onStorageError: a call the storage refused (the call itself was answered already). */
export function reportStorageFailure(_failure: UiStorageFailure): void {
  setFailed(true);
}

/** Has the storage refused a call this session? Reactive. */
export const storageFailed = failed;

/** Should the frame show its notice? A failure, and not put away yet. Reactive. */
export const storageNoticeShown = () => failed() && !dismissed();

/** Put the notice away for the session. */
export function dismissStorageNotice(): void {
  setDismissed(true);
}
