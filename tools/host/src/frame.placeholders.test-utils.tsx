// Placeholders for the Round sidebar, round bar, map and roster card, the Submissions sidebar and Setup's
// TPG bot card, and the Communications page: frame.equivalence.test.tsx mounts them in place of the real
// ones (vi.mock), so the frame's cases stay about the frame, Setup and Generators, and frame-goldens.json
// as recorded. The pages' own cases (round.cases.test-utils.ts, submissions.cases.test-utils.ts,
// communications.cases.test-utils.ts) play the real ones, and hand the other pages these same
// placeholders. The placeholder for the Discord preview (DiscordPreview, below) is here too, for the
// round's and the submissions' cases.

import { For } from 'solid-js';
import type { Accessor } from 'solid-js';
import type { LeaderboardResult } from '@tpg-kit/scoring';

export function RoundMode(_props: object) {
  return <p class="text-sm text-text-muted">A stand-in for the Round page.</p>;
}

export function NextStepBar() {
  return <p class="text-sm text-text-muted">A stand-in for the round bar.</p>;
}

export function HostMap(_props: object) {
  return (
    <div class="flex-1 h-full flex items-center justify-center px-4">
      <p class="text-sm text-text-muted">A stand-in for the map.</p>
    </div>
  );
}

export function PlayerRoster() {
  return (
    <div class="rounded-lg border border-white/10 bg-bg-secondary px-4 py-3">
      <p class="text-sm text-text-muted">A stand-in for the players and teams card.</p>
    </div>
  );
}

export function SubmissionsMode() {
  return <p class="text-sm text-text-muted">A stand-in for the Submissions page.</p>;
}

export function BotGameCard() {
  return (
    <div class="rounded-lg border border-white/10 bg-bg-secondary px-4 py-3">
      <p class="text-sm text-text-muted">A stand-in for the TPG bot card.</p>
    </div>
  );
}

export function CommunicationsMode() {
  return (
    <div class="h-full overflow-y-auto">
      <div class="max-w-3xl mx-auto px-4 py-6 space-y-2">
        <h1 class="text-lg font-semibold text-text-primary">Communications</h1>
        <p class="text-sm text-text-secondary">A stand-in for the Communications page.</p>
      </div>
    </div>
  );
}

// The Discord preview's placeholder, for ConfirmDialog's PostPreview: each message's words as they are,
// plainly.
export function DiscordPreview(props: { parts: string[] }) {
  return (
    <div class="space-y-2 rounded-lg bg-bg-tertiary px-3 py-2">
      <For each={props.parts}>{(part) => <p class="whitespace-pre-wrap break-words text-sm text-text-secondary">{part}</p>}</For>
    </div>
  );
}

// Placeholders for the Leaderboard, Standings and Contexts pages, the drift bar and the Submissions page's
// live board button, for the frame's, the round's, the submissions' and the communications' cases (their
// equivalence tests mock them in). The publishing cases (publishing.cases.test-utils.ts) play the real ones.

interface LeaderboardModeProps {
  leaderboard: Accessor<LeaderboardResult>;
}

export function LeaderboardMode(_props: LeaderboardModeProps) {
  return (
    <div class="h-full overflow-y-auto">
      <div class="max-w-3xl mx-auto px-4 py-6 space-y-2">
        <h1 class="text-lg font-semibold text-text-primary">Leaderboard</h1>
        <p class="text-sm text-text-secondary">A stand-in for the Leaderboard page.</p>
      </div>
    </div>
  );
}

export function LeaderboardDriftBar() {
  return null;
}

export function ScoreboardMode() {
  return (
    <div class="h-full overflow-y-auto">
      <div class="max-w-3xl mx-auto px-4 py-6 space-y-2">
        <h1 class="text-lg font-semibold text-text-primary">Standings</h1>
        <p class="text-sm text-text-secondary">A stand-in for the Standings page.</p>
      </div>
    </div>
  );
}

export function ConfigurationsMode() {
  return (
    <div class="h-full overflow-y-auto">
      <div class="max-w-3xl mx-auto px-4 py-6 space-y-2">
        <h1 class="text-lg font-semibold text-text-primary">Contexts</h1>
        <p class="text-sm text-text-secondary">A stand-in for the Contexts page.</p>
      </div>
    </div>
  );
}

export function LiveBoardUpdateButton(_props: { class?: string; compact?: boolean }) {
  return <p class="text-[11px] text-text-muted">A stand-in for the live board button.</p>;
}
