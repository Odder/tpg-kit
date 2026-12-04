// Confirm-before-overwrite dialog for cloud restores.
//
// Restoring REPLACES the local context, so before anything is touched the
// host sees a Local vs Cloud comparison. Rows where local is ahead of the
// cloud copy go red and arm an extra "Replace my local context" checkbox —
// losing local work must take three deliberate steps (Restore → tick → button),
// and even then CloudBackupCard keeps a pre-restore snapshot with an Undo.
//
// There's deliberately no "local last modified" column: contexts carry no
// updatedAt (stamping one on every debounced sync would defeat the backup's
// contentHash dirty check), so honest counts beat a fake timestamp.

import { Show, createMemo, createSignal } from 'solid-js';
import { Modal } from '@tpg-kit/ui';
import { Button } from '@tpg-kit/ui';
import type { HostConfig } from '@tpg-kit/scoring';
import type { BackupManifest } from '@tpg-kit/client';

interface DiffRow {
  label: string;
  local: number;
  cloud: number;
}

/** Distinct player ids a context references (teams + submissions + history). */
function referencedPlayerCount(ctx: HostConfig): number {
  const ids = new Set<string>();
  const addTeams = (teams?: { memberIds: string[] }[]) =>
    teams?.forEach(t => t.memberIds.forEach(id => id && ids.add(id)));
  addTeams(ctx.teams);
  for (const m of ctx.threadMessages ?? []) for (const e of m.entries) if (e.playerId) ids.add(e.playerId);
  for (const r of ctx.rounds ?? []) {
    addTeams(r.snapshot?.teams);
    for (const m of r.snapshot?.threadMessages ?? []) for (const e of m.entries) if (e.playerId) ids.add(e.playerId);
    for (const row of r.outcome?.rows ?? []) for (const id of row.playerIds ?? []) ids.add(id);
  }
  return ids.size;
}

function submissionCount(ctx: HostConfig): number {
  const snapshots = (ctx.rounds ?? []).reduce(
    (sum, r) => sum + (r.snapshot?.threadMessages?.length ?? 0),
    0
  );
  return (ctx.threadMessages?.length ?? 0) + snapshots;
}

interface RestoreDiffDialogProps {
  isOpen: boolean;
  onClose: () => void;
  manifest: BackupManifest;
  /** The matching local context, or null when it only exists in the cloud. */
  local: HostConfig | null;
  onConfirm: () => void;
}

export function RestoreDiffDialog(props: RestoreDiffDialogProps) {
  const [acknowledged, setAcknowledged] = createSignal(false);

  const rows = createMemo<DiffRow[]>(() => {
    const local = props.local;
    const cloud = props.manifest.stats;
    const localRounds = local?.rounds ?? [];
    return [
      { label: 'Rounds', local: localRounds.length, cloud: cloud.rounds },
      {
        label: 'Locked rounds',
        local: localRounds.filter(r => r.status === 'locked').length,
        cloud: cloud.lockedRounds,
      },
      { label: 'Submissions', local: local ? submissionCount(local) : 0, cloud: cloud.submissions },
      { label: 'Teams', local: local?.teams?.length ?? 0, cloud: cloud.teams },
      { label: 'Players', local: local ? referencedPlayerCount(local) : 0, cloud: cloud.players },
    ];
  });

  /** Local has MORE of something than the backup — restoring discards it. */
  const localAhead = createMemo(() => props.local !== null && rows().some(r => r.local > r.cloud));
  const canConfirm = () => !localAhead() || acknowledged();

  const confirm = () => {
    if (!canConfirm()) return;
    setAcknowledged(false);
    props.onConfirm();
  };

  return (
    <Modal isOpen={props.isOpen} onClose={props.onClose} title={`Restore "${props.manifest.name}"`} size="sm">
      <div class="px-4 md:px-6 py-4 space-y-4">
        <Show
          when={props.local}
          fallback={
            <p class="text-sm text-text-secondary">
              This competition isn't on this device yet — restoring adds it, nothing gets
              overwritten.
            </p>
          }
        >
          <p class="text-sm text-text-secondary">
            Restoring <span class="font-medium text-text-primary">overwrites your local copy</span>{' '}
            with the cloud backup from{' '}
            {new Date(props.manifest.updatedAt).toLocaleString()} ({props.manifest.deviceLabel}).
          </p>
        </Show>

        <table class="w-full text-sm">
          <thead>
            <tr class="text-xs text-text-muted">
              <th class="text-left font-medium pb-1"></th>
              <th class="text-right font-medium pb-1 pr-4">Local</th>
              <th class="text-right font-medium pb-1">Cloud</th>
            </tr>
          </thead>
          <tbody>
            {rows().map(row => {
              const losing = props.local !== null && row.local > row.cloud;
              return (
                <tr class={losing ? 'text-accent-red' : 'text-text-secondary'}>
                  <td class="py-0.5">{row.label}</td>
                  <td class="py-0.5 text-right pr-4 tabular-nums">{props.local ? row.local : '—'}</td>
                  <td class="py-0.5 text-right tabular-nums">{row.cloud}</td>
                </tr>
              );
            })}
          </tbody>
        </table>

        <Show when={localAhead()}>
          <div class="p-3 rounded-lg border border-accent-red/40 bg-accent-red/10 space-y-2">
            <p class="text-xs text-accent-red font-medium">
              Your local context has MORE data than this backup (red rows). Restoring will
              discard that local work.
            </p>
            <label class="flex items-center gap-2 text-xs text-text-primary cursor-pointer">
              <input
                type="checkbox"
                checked={acknowledged()}
                onChange={e => setAcknowledged(e.currentTarget.checked)}
              />
              Replace my local context anyway
            </label>
          </div>
        </Show>

        <div class="flex justify-end gap-2 pt-1">
          <Button size="sm" variant="secondary" onClick={props.onClose}>
            Cancel
          </Button>
          <Button size="sm" onClick={confirm} disabled={!canConfirm()}>
            {props.local ? 'Overwrite local context' : 'Restore context'}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
