import type { JSX } from '@solidjs/web';
import { type Accessor, createContext, Show, useContext } from 'solid-js';
import { fiveKLabel } from '@tpg-kit/scoring';
import { downloadBlob } from '@tpg-kit/browser';
import { slugify } from '@tpg-kit/client';
import { hasComplexTargets, roundTargetsKML, type LeaderboardSnapshot, type SnapshotRound, type SnapshotRow } from '@tpg-kit/board';
import { describeScoreAs } from '@tpg-kit/scoring';
import { ScoreAsIcon } from '@tpg-kit/ui';
import { openInDiscordApp } from '../discord-link';
import { fmtPts } from '@tpg-kit/board';
import { BreakdownTrigger } from './ScoreBreakdown';
import type { Breakdown } from '@tpg-kit/board';
import { distanceUnit } from '@tpg-kit/shell/settings';

/** Rank → medal emoji or "#N". Shared by every leaderboard tab. */
export function medal(rank: number): string {
  return rank === 1 ? '🥇' : rank === 2 ? '🥈' : rank === 3 ? '🥉' : `#${rank}`;
}

/**
 * The "score as" mark beside a distance: the host scored this from somewhere
 * other than where it was submitted, or tied it with someone by ruling. Hover
 * says which, with the host's note. Renders nothing on ordinary rows.
 */
export function ScoreAsMark(props: { row: { scoreAs?: SnapshotRow['scoreAs']; scoredAt?: unknown } }) {
  return (
    <Show when={props.row.scoreAs}>
      <span class="lb-scoreas" title={describeScoreAs(props.row, props.row.scoreAs?.tiedWith ?? [])}>
        <ScoreAsIcon class="w-3 h-3" />
      </span>
    </Show>
  );
}

/**
 * The "not yet verified" mark: this submission is still waiting for a host's
 * check. One small mark everywhere a live round's rows appear; the line above
 * the tabs says what it means. Renders nothing on anything else.
 */
export function UnverifiedMark(props: { row?: { unverified?: boolean }; always?: boolean }) {
  return (
    <Show when={props.always || props.row?.unverified}>
      <span class="lb-unverified" title="Not yet verified: this submission is waiting for the host's check" aria-label="Not yet verified">
        <svg class="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
          <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
        </svg>
      </span>
    </Show>
  );
}

/** A thin 0..1 strength bar with an optional 0–100 label. */
export function StrengthBar(props: { value: number; color?: string; showLabel?: boolean }) {
  const pct = () => Math.round(Math.max(0, Math.min(1, props.value)) * 100);
  return (
    <div class="flex items-center gap-1.5">
      <div class="flex-1 h-1.5 rounded-full bg-white/10 overflow-hidden">
        <div class="h-full rounded-full" style={{ width: `${pct()}%`, background: props.color ?? '#38bdf8' }} />
      </div>
      <Show when={props.showLabel}>
        <span class="text-[10px] text-text-muted w-6 text-right tabular-nums">{pct()}</span>
      </Show>
    </div>
  );
}

/** Discord "join the thread" CTA — the board's signup/submissions link. Opens
 *  the desktop app when it's installed, falling back to the web thread. */
export function DiscordJoinLink(props: { url: string; class?: string; label?: string }) {
  return (
    <a
      class={`lb-discord-join ${props.class ?? ''}`}
      href={props.url}
      target="_blank"
      rel="noopener noreferrer"
      onClick={(e) => {
        if (openInDiscordApp(props.url)) e.preventDefault();
      }}
    >
      <DiscordGlyph />
      <span class="flex-1">{props.label ?? 'Join the thread — sign up & submit here'}</span>
      <span aria-hidden="true" class="opacity-70">
        ↗
      </span>
    </a>
  );
}

/** Discord "Clyde" mark, sized to sit inline in the join button. */
function DiscordGlyph() {
  return (
    <svg class="w-4 h-4 shrink-0" viewBox="0 0 24 18" fill="currentColor" aria-hidden="true">
      <path d="M20.317 1.492A19.79 19.79 0 0 0 15.432 0c-.21.375-.454.879-.622 1.28a18.27 18.27 0 0 0-5.62 0A12.61 12.61 0 0 0 8.56 0 19.74 19.74 0 0 0 3.677 1.492C.533 6.17-.32 10.73.106 15.223a19.9 19.9 0 0 0 6.038 3.04c.488-.664.923-1.37 1.297-2.112a12.9 12.9 0 0 1-2.043-.978c.171-.126.34-.257.502-.392 3.94 1.826 8.206 1.826 12.098 0 .165.135.334.266.502.392-.652.383-1.34.71-2.046.98.374.74.808 1.446 1.297 2.11a19.86 19.86 0 0 0 6.041-3.04c.5-5.204-.838-9.723-3.515-13.73ZM8.02 12.46c-1.183 0-2.157-1.085-2.157-2.42 0-1.334.955-2.42 2.157-2.42 1.21 0 2.176 1.095 2.157 2.42 0 1.335-.955 2.42-2.157 2.42Zm7.975 0c-1.183 0-2.157-1.085-2.157-2.42 0-1.334.955-2.42 2.157-2.42 1.21 0 2.176 1.095 2.157 2.42 0 1.335-.947 2.42-2.157 2.42Z" />
    </svg>
  );
}

/** Micro section label (monospace, tracked, dim). */
export function SectionLabel(props: { children: JSX.Element; class?: string }) {
  return <div class={`lb-label ${props.class ?? ''}`}>{props.children}</div>;
}

/**
 * Small points pill. `fmt` overrides the default formatting (e.g. golf metres).
 * With a `breakdown` it opens the score's receipt on hover / tap.
 */
export function PointChip(props: { value: number; live?: boolean; fmt?: (n: number) => string; breakdown?: Breakdown | null }) {
  return (
    <BreakdownTrigger data={props.breakdown}>
      <span class={['lb-pts', { 'lb-pts-live': props.live }]}>{(props.fmt ?? fmtPts)(props.value)}</span>
    </BreakdownTrigger>
  );
}

/** The board's 5K distance (snapshot.fiveKMeters), for badges deep in a tab. */
export const BoardFiveK = createContext<Accessor<number | undefined>>(() => undefined);

/** Gold "5K" badge — a near-perfect hit (within the board's 5K distance). */
export function FiveKBadge(props: { class?: string }) {
  const meters = useContext(BoardFiveK);
  return (
    <span class={`lb-5k ${props.class ?? ''}`} title={`Within ${fiveKLabel(meters(), distanceUnit())} of the target — a perfect 5K`}>
      5K
    </span>
  );
}

/**
 * "KML" action — downloads the round's targets (only — no submissions) as a
 * Google My Maps-ready file. Renders nothing when the targets are trivially
 * copyable (a single point): the button earns its spot only when there are
 * several targets or a line.
 */
export function TargetsKmlButton(props: { snapshot: LeaderboardSnapshot; round: SnapshotRound; class?: string }) {
  const download = () => {
    const kml = roundTargetsKML(props.snapshot, props.round);
    const file = `${slugify(props.snapshot.title)}-round-${props.round.index}-targets.kml`;
    downloadBlob(new Blob([kml], { type: 'application/vnd.google-earth.kml+xml' }), file);
  };
  return (
    <Show when={hasComplexTargets(props.round)}>
      <button class={`lb-analyse ${props.class ?? ''}`} title="Download the targets as KML — import it into Google My Maps or Earth" onClick={download}>
        KML ↓
      </button>
    </Show>
  );
}

/** Rank numeral with podium tint. */
export function RankBadge(props: { rank: number }) {
  return (
    <span
      class={[
        'lb-rank',
        {
          'lb-rank-1': props.rank === 1,
          'lb-rank-2': props.rank === 2,
          'lb-rank-3': props.rank === 3,
        },
      ]}
    >
      {props.rank}
    </span>
  );
}
