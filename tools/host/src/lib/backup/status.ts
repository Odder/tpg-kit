// Backup status signals, dependency-free on purpose: the nav UserChip reads
// these on every page, and must not drag the host stores (and their IndexedDB
// hydration) into unrelated bundles. The scheduler writes them.

import { createSignal } from 'solid-js';

export type BackupStatus = 'idle' | 'syncing' | 'ok' | 'error';

const [backupStatus, setBackupStatus] = createSignal<BackupStatus>('idle');
const [lastBackupAt, setLastBackupAt] = createSignal<number | null>(null);
const [backupError, setBackupError] = createSignal<string | null>(null);

export { backupStatus, lastBackupAt, backupError };
export { setBackupStatus, setLastBackupAt, setBackupError };
