// The cloud backup's status line in the user chip's menu: the host's userMenu.status slot (tool.ts imports
// it eagerly, so it's in the site's first chunk and stays tiny: solid-js and lib/backup/status.ts, none of
// the host's stores). The shell renders it between who is signed in and the server list. It shows
// nothing until this tab's backup scheduler has run.
import { Show } from 'solid-js';
import { backupStatus, lastBackupAt } from './lib/backup/status';

export default function BackupStatus() {
  return (
    <>
      {/* Backup status — only meaningful once the host scheduler ran. */}
      <Show when={backupStatus() !== 'idle'}>
        <div class="px-2 pt-2 flex items-center gap-1.5 text-[11px] text-text-muted">
          <span
            class={`w-1.5 h-1.5 rounded-full flex-shrink-0 ${
              backupStatus() === 'error' ? 'bg-accent-red' : backupStatus() === 'syncing' ? 'bg-accent-blue animate-pulse' : 'bg-accent-green'
            }`}
          />
          {backupStatus() === 'error'
            ? 'Cloud backup failing — will retry'
            : backupStatus() === 'syncing'
              ? 'Backing up…'
              : lastBackupAt()
                ? `Cloud backup: ${formatAgo(lastBackupAt()!)}`
                : 'Cloud backup: up to date'}
        </div>
      </Show>
    </>
  );
}

function formatAgo(ms: number): string {
  const delta = Date.now() - ms;
  if (delta < 60_000) return 'just now';
  const min = Math.floor(delta / 60_000);
  if (min < 60) return `${min} min ago`;
  const hr = Math.floor(min / 60);
  return hr < 24 ? `${hr}h ago` : `${Math.floor(hr / 24)}d ago`;
}
