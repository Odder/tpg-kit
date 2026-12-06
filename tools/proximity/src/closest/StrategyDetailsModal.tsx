import { type Accessor, For, Show } from 'solid-js';
import { Modal } from '@tpg-kit/ui';
import { formatDistance } from '@tpg-kit/shell/settings';
import type { ClosestGroup } from '@tpg-kit/geo';
import type { StrategyReportData, StrategyRecommendation } from '@tpg-kit/strategy';

/**
 * "Strategy Details" modal — opens off the StrategyCard's "Show details" button.
 *
 * Renders the structured `StrategyReportData` produced by the Rust strategy
 * compute. Three sections:
 *
 *   1. **Your candidates** — for each candidate the recommender ranked, a rank
 *      histogram across the sampled round-1 games. This is the "why is the
 *      number 4.2 instead of 4 or 5" view.
 *   2. **Other teams** — each opponent team's consensus pick, full submission
 *      distribution from the FP iteration history, and what they're expected
 *      to score in the same sampled games.
 *   3. **A typical round** — one representative game where each opponent plays
 *      its consensus pick and you play the top recommendation, sorted by rank.
 *
 * Names live on the JS side; the Rust report only references global team and
 * member indices, which we resolve here against the live `groups` data.
 */

export interface StrategyDetailsModalProps {
  isOpen: boolean;
  onClose: () => void;
  report: Accessor<StrategyReportData | null>;
  recommendations: Accessor<StrategyRecommendation[]>;
  groups: Accessor<ClosestGroup[]>;
}

const fmtPts = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(2));
const fmtPct = (n: number) =>
  n >= 0.995 ? '100%' : n < 0.005 ? '0%' : `${(n * 100).toFixed(0)}%`;
const fmtDist = (km: number) =>
  Number.isFinite(km) ? formatDistance(km) : '—';

export function StrategyDetailsModal(props: StrategyDetailsModalProps) {
  return (
    <Modal isOpen={props.isOpen} onClose={props.onClose} title="Strategy details" size="lg">
      <div class="px-4 md:px-6 py-4 max-h-[calc(95vh-4rem)] overflow-y-auto space-y-6">
        <Show
          when={props.report()}
          fallback={
            <p class="text-sm text-text-secondary">
              No report yet — recompute the strategy to see the breakdown.
            </p>
          }
        >
          {report => (
            <>
              <Header report={report()} />
              <YourCandidatesSection
                report={report()}
                recommendations={props.recommendations}
                groups={props.groups}
              />
              <OtherTeamsSection report={report()} groups={props.groups} />
              <TypicalRoundSection report={report()} groups={props.groups} />
            </>
          )}
        </Show>
      </div>
    </Modal>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Header — the meta line ("based on N samples from iters X-Y")
// ─────────────────────────────────────────────────────────────────────────────

function Header(props: { report: StrategyReportData }) {
  return (
    <div class="text-xs text-text-tertiary leading-relaxed">
      Each opponent's submission was resolved with depth-2 lookahead from THAT
      opponent's perspective — same depth your team uses, instead of leaving
      them at depth-1 best response. Single-element distributions are clear
      depth-2 winners; 50/50 splits mean depth-2 is also indifferent (real
      uncertainty). Based on {props.report.numRound1Samples} sampled round-1
      games and {props.report.iterationsRun} FP iterations.
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Section 1: Your candidates
// ─────────────────────────────────────────────────────────────────────────────

function YourCandidatesSection(props: {
  report: StrategyReportData;
  recommendations: Accessor<StrategyRecommendation[]>;
  groups: Accessor<ClosestGroup[]>;
}) {
  const myGroup = () => props.groups()[props.report.myTeamIndex];
  const myTeamReport = () => props.report.teams[props.report.myTeamIndex];

  return (
    <section>
      <h3 class="text-sm font-semibold text-text-primary mb-2">Your candidates</h3>
      <p class="text-xs text-text-tertiary mb-3">
        For each member, the distance to the current target and the rank
        histogram across the sampled games. The rank histogram is where the
        fractional currentPoints number comes from — e.g. "4.2" means about
        80% of sampled games have you at rank 5 and 20% at rank 4.
      </p>
      <div class="space-y-3">
        <For each={props.report.myCandidates}>
          {(cand, i) => {
            const member = () => myGroup()?.members?.[cand.memberIndex];
            const rec = () => props.recommendations()[i()];
            const distance = () =>
              myTeamReport()?.memberDistances?.[cand.memberIndex] ?? Infinity;
            return (
              <div class="rounded-md border border-border bg-bg-secondary/30 p-3">
                <div class="flex items-baseline justify-between gap-2 mb-2">
                  <div class="text-sm font-medium text-text-primary flex items-baseline gap-2">
                    <span>
                      {i() + 1}. {member()?.name ?? `Member ${cand.memberIndex}`}
                    </span>
                    <span class="text-xs text-text-tertiary tabular-nums">
                      {fmtDist(distance())}
                    </span>
                  </div>
                  <Show when={rec()}>
                    <div class="text-xs text-text-tertiary">
                      {fmtPts(rec()!.currentPoints)} pts now ·{' '}
                      {fmtPts(rec()!.totalExpectedPoints)} total
                    </div>
                  </Show>
                </div>
                <RankHistogram
                  distribution={cand.rankDistribution}
                  numTeams={props.report.numTeamsInField}
                />
              </div>
            );
          }}
        </For>
      </div>
    </section>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Section 2: Other teams
// ─────────────────────────────────────────────────────────────────────────────

function OtherTeamsSection(props: {
  report: StrategyReportData;
  groups: Accessor<ClosestGroup[]>;
}) {
  // List every team except mine that has at least one finite-distance member
  // (i.e., is actually part of the field).
  const opponentTeams = () => {
    const out: Array<{ teamIdx: number; team: StrategyReportData['teams'][number]; group: ClosestGroup | undefined }> = [];
    props.report.teams.forEach((team, idx) => {
      if (idx === props.report.myTeamIndex) return;
      const hasFiniteMember = team.memberDistances.some(d => Number.isFinite(d));
      if (!hasFiniteMember) return;
      out.push({ teamIdx: idx, team, group: props.groups()[idx] });
    });
    // Sort by expected points descending — strongest opponents first.
    out.sort((a, b) => {
      const ap = props.report.teams[a.teamIdx].expectedPoints;
      const bp = props.report.teams[b.teamIdx].expectedPoints;
      return bp - ap;
    });
    return out;
  };

  return (
    <section>
      <h3 class="text-sm font-semibold text-text-primary mb-2">Other teams</h3>
      <p class="text-xs text-text-tertiary mb-3">
        For each opponent, every member listed by current distance to the
        target. The bar shows their depth-2 plausibility — 100% on a clear
        depth-2 winner, 50/50 (or N/N) when depth-2 lookahead is genuinely
        indifferent across multiple equally-strong picks. Teams sorted by
        strongest expected score first.
      </p>
      <div class="space-y-3">
        <For each={opponentTeams()}>
          {({ teamIdx, team, group }) => {
            const consensusName = () => {
              if (team.consensusPick < 0) return '—';
              return group?.members?.[team.consensusPick]?.name ?? `Member ${team.consensusPick}`;
            };
            // Sort ALL members by current distance (closest first). Drop members
            // with infinity distance (ineligible).
            const ranked = () => {
              return team.memberDistances
                .map((distance, idx) => ({
                  idx,
                  distance,
                  freq: team.submissionFreqs[idx] ?? 0,
                }))
                .filter(r => Number.isFinite(r.distance))
                .sort((a, b) => a.distance - b.distance);
            };
            return (
              <div class="rounded-md border border-border bg-bg-secondary/30 p-3">
                <div class="flex items-baseline justify-between gap-2 mb-2">
                  <div class="text-sm font-medium text-text-primary">
                    {group?.name ?? `Team ${teamIdx}`}
                  </div>
                  <div class="text-xs text-text-tertiary">
                    expects {fmtPts(team.expectedPoints)} pts
                  </div>
                </div>
                <div class="text-xs text-text-secondary mb-2">
                  Consensus pick: <span class="text-text-primary">{consensusName()}</span>
                </div>
                <Show when={ranked().length > 0}>
                  <div class="space-y-1">
                    <For each={ranked()}>
                      {row => {
                        const memberName = () =>
                          group?.members?.[row.idx]?.name ?? `Member ${row.idx}`;
                        const isConsensus = row.idx === team.consensusPick;
                        return (
                          <MemberBar
                            label={memberName()}
                            distance={row.distance}
                            fraction={row.freq}
                            highlight={isConsensus}
                          />
                        );
                      }}
                    </For>
                  </div>
                </Show>
              </div>
            );
          }}
        </For>
      </div>
    </section>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Section 3: A typical round
// ─────────────────────────────────────────────────────────────────────────────

function TypicalRoundSection(props: {
  report: StrategyReportData;
  groups: Accessor<ClosestGroup[]>;
}) {
  return (
    <Show when={props.report.averageGame}>
      {avg => {
        const rows = () => {
          const out: Array<{
            teamIdx: number;
            rank: number;
            points: number;
            submission: number;
            distance: number;
          }> = [];
          avg().submissions.forEach((sub, teamIdx) => {
            if (sub < 0) return;
            const teamReport = props.report.teams[teamIdx];
            const distance = teamReport?.memberDistances?.[sub] ?? Infinity;
            out.push({
              teamIdx,
              rank: avg().ranks[teamIdx],
              points: avg().points[teamIdx],
              submission: sub,
              distance,
            });
          });
          out.sort((a, b) => a.rank - b.rank);
          return out;
        };
        return (
          <section>
            <h3 class="text-sm font-semibold text-text-primary mb-2">A typical round</h3>
            <p class="text-xs text-text-tertiary mb-3">
              One representative game: every opponent plays their consensus
              pick and you play your top recommendation. Sorted closest →
              farthest, so you can see who's actually competing for the top.
            </p>
            <div class="rounded-md border border-border overflow-hidden">
              <table class="w-full text-sm">
                <thead class="bg-bg-secondary/50 text-xs text-text-tertiary">
                  <tr>
                    <th class="text-left px-3 py-2 font-medium">Rank</th>
                    <th class="text-left px-3 py-2 font-medium">Team</th>
                    <th class="text-left px-3 py-2 font-medium">Submitted</th>
                    <th class="text-right px-3 py-2 font-medium">Distance</th>
                    <th class="text-right px-3 py-2 font-medium">Points</th>
                  </tr>
                </thead>
                <tbody>
                  <For each={rows()}>
                    {row => {
                      const group = () => props.groups()[row.teamIdx];
                      const isMe = () => row.teamIdx === props.report.myTeamIndex;
                      const memberName = () =>
                        group()?.members?.[row.submission]?.name ?? `Member ${row.submission}`;
                      return (
                        <tr
                          class={['border-t border-border', { 'bg-accent-orange/10': isMe() }]}
                        >
                          <td class="px-3 py-2 text-text-primary font-medium">
                            {row.rank}
                          </td>
                          <td class="px-3 py-2 text-text-primary">
                            {group()?.name ?? `Team ${row.teamIdx}`}
                            <Show when={isMe()}>
                              <span class="ml-1 text-xs text-text-tertiary">(you)</span>
                            </Show>
                          </td>
                          <td class="px-3 py-2 text-text-secondary">
                            {memberName()}
                          </td>
                          <td class="px-3 py-2 text-right text-text-tertiary tabular-nums">
                            {fmtDist(row.distance)}
                          </td>
                          <td class="px-3 py-2 text-right text-text-primary tabular-nums">
                            {fmtPts(row.points)}
                          </td>
                        </tr>
                      );
                    }}
                  </For>
                </tbody>
              </table>
            </div>
          </section>
        );
      }}
    </Show>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Bits
// ─────────────────────────────────────────────────────────────────────────────

function RankHistogram(props: { distribution: number[]; numTeams: number }) {
  // The most common rank dominates the bar visually. Hide ranks below 1% to
  // avoid noise; show the rest as horizontal bars.
  const rows = () => {
    return props.distribution
      .map((freq, idx) => ({ rank: idx + 1, freq }))
      .filter(r => r.freq >= 0.01)
      .sort((a, b) => b.freq - a.freq);
  };
  return (
    <Show
      when={rows().length > 0}
      fallback={<div class="text-xs text-text-tertiary">No rank data</div>}
    >
      <div class="space-y-1">
        <For each={rows()}>
          {row => <FreqBar label={`Rank ${row.rank}`} fraction={row.freq} />}
        </For>
      </div>
    </Show>
  );
}

function FreqBar(props: { label: string; fraction: number }) {
  const widthPct = () => Math.max(2, props.fraction * 100);
  return (
    <div class="flex items-center gap-2 text-xs">
      <div class="w-24 shrink-0 text-text-secondary truncate">{props.label}</div>
      <div class="flex-1 h-3 bg-bg-secondary/60 rounded-sm overflow-hidden">
        <div
          class="h-full bg-accent-orange/60"
          style={{ width: `${widthPct()}%` }}
        />
      </div>
      <div class="w-10 text-right text-text-tertiary tabular-nums">
        {fmtPct(props.fraction)}
      </div>
    </div>
  );
}

/**
 * MemberBar — like FreqBar but with member distance shown alongside, and
 * optional highlighting for the consensus pick. Used in the OtherTeams section
 * where we list all members (not just the FP picks) so the user can see why
 * FP locked onto whoever it locked onto.
 */
function MemberBar(props: {
  label: string;
  distance: number;
  fraction: number;
  highlight?: boolean;
}) {
  const widthPct = () => Math.max(0, props.fraction * 100);
  return (
    <div
      class={['flex items-center gap-2 text-xs rounded-sm px-1 py-0.5', { 'bg-accent-orange/10': !!props.highlight }]}
    >
      <div
        class={[
          'w-28 shrink-0 truncate',
          {
            'text-text-primary font-medium': !!props.highlight,
            'text-text-secondary': !props.highlight,
          },
        ]}
      >
        {props.label}
      </div>
      <div class="w-16 shrink-0 text-text-tertiary tabular-nums text-right">
        {fmtDist(props.distance)}
      </div>
      <div class="flex-1 h-3 bg-bg-secondary/60 rounded-sm overflow-hidden">
        <Show when={widthPct() > 0}>
          <div
            class={[
              'h-full',
              {
                'bg-accent-green/70': !!props.highlight,
                'bg-accent-orange/60': !props.highlight,
              },
            ]}
            style={{ width: `${widthPct()}%` }}
          />
        </Show>
      </div>
      <div class="w-10 text-right text-text-tertiary tabular-nums">
        {fmtPct(props.fraction)}
      </div>
    </div>
  );
}
