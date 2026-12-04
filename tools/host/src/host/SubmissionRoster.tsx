import { Show, For, createMemo, type Accessor } from 'solid-js';
import { Button } from '@tpg-kit/ui';
import { teams, playerName, activeMembers } from '../stores/host';
import { FlagName } from '@tpg-kit/ui';

export interface RosterStatus {
  missing: string[];
  /** Who the copy button may mention. Anyone who's opted out of pings isn't among them. */
  toMention?: { name: string; optedOut?: boolean }[];
  extras: string[];
}

interface SubmissionRosterProps {
  /** Per-team submission progress. */
  status: Accessor<RosterStatus>;
  /** The set of player IDs that have a counted submission this round. */
  submitted: Accessor<Set<string>>;
  copiedMissing?: Accessor<boolean>;
  /** Absent: no copy button (the TPG bot pings who's missing instead). */
  onCopyMissing?: () => void;
  onOpenPlayer?: (playerId: string) => void;
}

/**
 * Read-only roster + submission status for the Submissions page: who's in, who's
 * submitted, who's still missing. The roster itself is managed on the Setup page
 * (and grows as submissions are approved) — it is deliberately NOT editable here,
 * so scoring a round can't accidentally reshape the field.
 */
export function SubmissionRoster(props: SubmissionRosterProps) {
  const mentionable = () => {
    const status = props.status();
    return status.toMention ? status.toMention.filter(person => !person.optedOut).length : status.missing.length;
  };

  const isIn = (id: string) => props.submitted().has(id);
  // Only teams still in the running — eliminated competitors aren't expected to
  // submit, so they don't belong in the missing/waiting status.
  const activeTeams = createMemo(() => teams().filter(t => activeMembers(t).length > 0));

  return (
    <Show
      when={activeTeams().length > 0}
      fallback={
        <p class="text-xs text-text-muted py-1">
          Players appear here as you approve their submissions. Manage the roster and teams on the{' '}
          <span class="text-text-secondary">Setup</span> page.
        </p>
      }
    >
      <div class="space-y-1.5">
        <For each={activeTeams()}>
          {team => {
            const members = () => activeMembers(team);
            const done = () => members().filter(id => isIn(id)).length;
            const complete = () => done() === members().length;
            return (
              <div class="flex items-start gap-2 px-2 py-1 rounded bg-bg-tertiary/40">
                <span
                  class={`mt-0.5 text-[10px] font-semibold tabular-nums flex-shrink-0 ${complete() ? 'text-accent-green' : 'text-text-muted'}`}
                  title={complete() ? 'Complete' : 'Waiting on members'}
                >
                  {done()}/{members().length}
                </span>
                <div class="flex flex-wrap gap-1">
                  <For each={members()}>
                    {id => {
                      const name = () => playerName(id);
                      return (
                        <button
                          class={`px-1.5 py-0.5 text-[11px] rounded ${
                            isIn(id)
                              ? 'bg-accent-green/15 text-accent-green hover:bg-accent-green/25'
                              : 'bg-accent-orange/15 text-accent-orange cursor-default'
                          }`}
                          title={isIn(id) ? 'View this submission' : 'Hasn’t submitted yet'}
                          onClick={() => isIn(id) && props.onOpenPlayer?.(id)}
                        >
                          <FlagName text={name()} />
                        </button>
                      );
                    }}
                  </For>
                </div>
              </div>
            );
          }}
        </For>

        <Show when={props.onCopyMissing && mentionable() > 0}>
          <Button size="sm" variant="secondary" fullWidth onClick={() => props.onCopyMissing?.()}>
            <Show when={props.copiedMissing?.()} fallback={<span>Copy missing as @mentions ({mentionable()})</span>}>
              <span class="text-accent-green">Copied!</span>
            </Show>
          </Button>
        </Show>

        <Show when={props.status().extras.length > 0}>
          <div class="text-[11px] text-text-muted">
            Submitted but not on a team: <FlagName text={props.status().extras.join(', ')} /> — name mismatch? Fix it in Review.
          </div>
        </Show>
      </div>
    </Show>
  );
}
