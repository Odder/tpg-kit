import { Show } from 'solid-js';
import { Card } from '@tpg-kit/ui';
import { PlayerRoster } from './PlayerRoster';
import { CompetitionCard } from './CompetitionCard';
import { ContextInfoCard } from './ContextInfoCard';
import { BotGameCard } from './BotGameCard';
import { flagEnabled } from '@tpg-kit/shell/flags';
import { working, setActiveContextName, roundDefaults, setRoundDefaults } from '../stores/host';
import { DEFAULT_ROUND_DURATION_HOURS } from '@tpg-kit/scoring';

const inlineInput = 'px-2 py-1 bg-bg-tertiary border border-white/10 rounded-lg text-sm text-text-primary focus:outline-none focus:border-accent-blue/50';

/** Round-schedule defaults: one sentence — length + typical start time. */
function RoundScheduleCard() {
  const d = roundDefaults;
  const hours = () => d().durationHours ?? DEFAULT_ROUND_DURATION_HOURS;
  // Show the length in days when it divides cleanly, else hours.
  const unit = () => (hours() >= 24 && hours() % 24 === 0 ? 'days' : 'hours');
  const shown = () => (unit() === 'days' ? hours() / 24 : hours());
  const applyLength = (value: number, u: string) => {
    const h = Math.max(0, value) * (u === 'days' ? 24 : 1);
    setRoundDefaults({ durationHours: h > 0 ? h : undefined }); // 0 → back to the 2-day stock
  };

  /** The chosen start time as UTC ("16:00 UTC"), for a worldwide field. */
  const utcHint = () => {
    const m = /^(\d{1,2}):(\d{2})$/.exec(d().startTimeOfDay ?? '');
    if (!m) return null;
    const t = new Date();
    t.setHours(Number(m[1]), Number(m[2]), 0, 0);
    const p = (n: number) => n.toString().padStart(2, '0');
    return `${p(t.getUTCHours())}:${p(t.getUTCMinutes())} UTC`;
  };

  const summary = () => {
    const len = unit() === 'days' ? `${shown()} day${shown() === 1 ? '' : 's'}` : `${shown()}h`;
    return d().startTimeOfDay ? `${len} · ${d().startTimeOfDay}` : len;
  };

  return (
    <Card title="Round schedule" collapsible storageKey="host_setup_schedule" headerRight={<span class="text-[11px] text-text-muted">{summary()}</span>}>
      <div class="space-y-2">
        <div class="flex items-center gap-1.5 flex-wrap text-sm text-text-secondary">
          <span>Rounds run for</span>
          <input
            type="number"
            min="0"
            step={unit() === 'days' ? 0.5 : 1}
            class={`${inlineInput} w-16`}
            value={shown()}
            onInput={(e) => applyLength(Number(e.currentTarget.value) || 0, unit())}
          />
          <select class={inlineInput} value={unit()} onChange={(e) => applyLength(shown(), e.currentTarget.value)}>
            <option value="hours">hours</option>
            <option value="days">days</option>
          </select>
          <span>and start at</span>
          <input
            type="time"
            class={inlineInput}
            value={d().startTimeOfDay ?? ''}
            onInput={(e) => setRoundDefaults({ startTimeOfDay: e.currentTarget.value || undefined })}
          />
          <Show when={d().startTimeOfDay} fallback={<span class="text-xs text-text-muted">(optional — whenever the last round ends)</span>}>
            <span class="text-xs text-text-muted">= {utcHint()}</span>
            <button
              class="text-xs text-text-muted hover:text-text-primary"
              title="Clear the start time"
              onClick={() => setRoundDefaults({ startTimeOfDay: undefined })}
            >
              ✕
            </button>
          </Show>
        </div>
        <p class="text-[11px] text-text-muted">Prefills new rounds' start & end times — each round stays editable on the Round page.</p>
      </div>
    </Card>
  );
}

/**
 * Game-setup page: the competition's rules in one place — who's playing
 * (roster/teams) and how it runs (format). The operational pages (Round /
 * Submissions) stay focused on running a round.
 */
export function SetupMode() {
  return (
    <div class="h-full overflow-y-auto">
      <div class="max-w-3xl mx-auto px-4 py-6 space-y-4">
        <div>
          <h1 class="text-lg font-semibold text-text-primary">Setup</h1>
          <p class="text-sm text-text-muted mt-1">
            The rules for this competition — its name, player list and format. Use <span class="text-text-secondary">Contexts</span> to switch between
            competitions.
          </p>
        </div>

        <div class="space-y-1">
          <label class="text-xs text-text-muted">Competition name</label>
          <input
            class="w-full px-3 py-2 bg-bg-tertiary border border-white/10 rounded-lg text-sm text-text-primary focus:outline-none focus:border-accent-blue/50"
            value={working.name}
            placeholder="Name this competition"
            onInput={(e) => setActiveContextName(e.currentTarget.value)}
          />
        </div>

        <Show when={flagEnabled('botHook')}>
          <BotGameCard />
        </Show>

        <ContextInfoCard />

        <PlayerRoster />

        <CompetitionCard />

        <RoundScheduleCard />
      </div>
    </div>
  );
}
