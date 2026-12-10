import type { JSX } from '@solidjs/web';
import { createSignal, Show } from 'solid-js';
import { Modal } from '@tpg-kit/ui';
import { Tabs } from '@tpg-kit/ui';

/**
 * "How does this suggestion work?" — explainer modal for the Group-mode
 * strategy recommender.
 *
 * Two tabs:
 *   - Simple: ELI5, ~150 words, no jargon
 *   - Technical: trimmed but still rigorous; constants table + algorithm shape
 *
 * Both tabs must stay true to the actual implementation in
 * `src/lib/strategy/strategyWorker.ts` and `src/lib/strategy/precompute.ts`.
 * If you change those files, change this too.
 */

export interface StrategyExplanationModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export function StrategyExplanationModal(props: StrategyExplanationModalProps) {
  const [activeTab, setActiveTab] = createSignal<'simple' | 'technical'>('simple');

  return (
    <Modal isOpen={props.isOpen} onClose={props.onClose} title="How does this suggestion work?" size="lg">
      <div class="px-4 md:px-6 py-4 max-h-[calc(95vh-4rem)] overflow-y-auto">
        <div class="mb-4">
          <Tabs
            tabs={[
              { id: 'simple', label: 'Simple' },
              { id: 'technical', label: 'Technical' },
            ]}
            activeTab={activeTab()}
            onTabChange={id => setActiveTab(id as 'simple' | 'technical')}
            size="sm"
          />
        </div>

        <Show when={activeTab() === 'simple'}>
          <SimpleTab />
        </Show>
        <Show when={activeTab() === 'technical'}>
          <TechnicalTab />
        </Show>
      </div>
    </Modal>
  );
}

// ─────────────────────────────────────────────────────────────────────────
// Simple tab — ELI5, no jargon, ~150 words
// ─────────────────────────────────────────────────────────────────────────

function SimpleTab() {
  return (
    <div class="space-y-4 text-sm text-text-secondary leading-relaxed">
      <Section title="The puzzle">
        <p>
          You play 6 rounds. Each round a random spot shows up and your team picks one player to submit.
          <strong> Each player can only be used once.</strong> So the trick isn't picking your closest
          player today — it's not wasting them on a round where they don't matter.
        </p>
      </Section>

      <Section title="What we do">
        <p>
          For each of your players, we ask: "If you submit them right now, how many points do you expect
          to score across <em>all</em> the remaining rounds?"
        </p>
        <p>
          To answer that, we make up hundreds of pretend futures. In each pretend future, we figure out
          what the other teams would do (best move for them, given what they think you'll do), then what
          your best response is, and so on. We add up the points and average over all the pretend futures.
        </p>
        <p>
          The player with the highest total expected points wins the recommendation.
        </p>
      </Section>

      <Section title="The badges">
        <p>
          <BadgeIcon kind="check" /> means the algorithm settled on a clear answer.
          {' '}<BadgeIcon kind="wave" /> means the top picks were too close to call and we averaged across
          the back-and-forth.
        </p>
        <p>
          Click <strong>Recalculate</strong> to roll fresh dice. If the ranking stays the same, the answer
          is solid. If it shuffles, the call is borderline.
        </p>
      </Section>

      <Section title="What we don't know">
        <p>
          We assume seeds land randomly anywhere on land. If your real game biases seeds (e.g. only Europe),
          our predictions are biased the same way.
        </p>
        <p>
          We also assume other teams play smart — but for rounds far in the future, we use a quick guess
          for what they'd do instead of fully simulating their strategy. A perfect opponent would do a
          tiny bit better than our guess.
        </p>
      </Section>

      <p class="text-xs text-text-muted/70 italic pt-2 border-t border-white/10">
        The math behind it is in the <strong>Technical</strong> tab if you're curious.
      </p>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────
// Technical tab — for the curious; rigorous but trimmed
// ─────────────────────────────────────────────────────────────────────────

function TechnicalTab() {
  return (
    <div class="space-y-5 text-sm text-text-secondary leading-relaxed">
      <Section title="Game class">
        <p>
          Sequential, simultaneous-move, imperfect-information, N-player general-sum game with random
          nature moves (the seeds). Closely related to <strong>Colonel Blotto</strong> with sequential
          reveal — players ("troops") allocated to seeds ("battlefields"), but battlefields are revealed
          one at a time and "troop strength" is a function of geographic coverage.
        </p>
      </Section>

      <Section title="Solution method">
        <p>
          <strong>Sequential best-response fictitious play</strong> for round 1, with depth-4 nested
          lookahead for every eligible candidate.
        </p>
        <table class="w-full text-xs mt-2">
          <thead>
            <tr class="border-b border-white/10">
              <th class="text-left py-1.5 pr-3 text-text-muted font-medium">Round</th>
              <th class="text-left py-1.5 text-text-muted font-medium">Model</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-white/5">
            <Row r="1" m="Outer FP, every team plays best response, time-averaged across iterations" />
            <Row r="2" m="Mini-FP nested per sampled round-2 seed" />
            <Row r="3" m="Mini-FP nested per sampled round-3 seed" />
            <Row r="4" m="Mini-FP nested per sampled round-4 seed" />
            <Row r="5+" m="Hungarian-min-distance per opponent (smart but not strategic) + Hungarian-max-points for me" />
          </tbody>
        </table>
        <p class="text-xs text-text-muted/80 italic mt-2">
          For 2-player zero-sum, FP converges to Nash exactly. For N-player general-sum (our case), it
          converges to a coarse-correlated equilibrium at best, and is not guaranteed to converge in finite
          iterations — hence the cap and time-averaging fallback.
        </p>
      </Section>

      <Section title="Variance reduction">
        <p>
          <strong>Common Random Numbers (CRN).</strong> All refined candidates are evaluated against
          identical sampled futures — round-2/3/4 seed sequences are precomputed once per phase 2 and
          shared across every candidate. This dramatically reduces the variance of <em>score differences</em>,
          which is what determines ranking stability.
        </p>
        <p>
          <strong>Time-averaging.</strong> Phase-1 scores are averaged across all FP iterations rather than
          taken from the final iteration. For phase-2 we use the mode-of-history opponent profile to stay
          consistent with phase-1's averaging.
        </p>
      </Section>

      <Section title="Algorithm shape">
        <pre class="text-[10px] leading-snug bg-bg-primary/60 border border-white/10 rounded p-3 overflow-x-auto font-mono text-text-muted">{`phase1():
  initialize each team's submission via greedy
  for iter in maxIterations:
    for team in competingTeams:
      best = scoreAllCandidatesDepth1(team, currentSubmissions, ...)
      update currentSubmission[team]
    snapshot myTeam's scores against end-of-iter profile
    if no team changed: break
  return averageHistory(snapshots), modeProfile(opponentHistory)

phase2(rankedCandidates, modeProfile):
  precompute sharedRound2Seeds[5],
             sharedRound3Seeds[5][6],
             sharedRound4Seeds[5][6][4]
  for candidate in rankedCandidates[:REFINEMENT_K]:
    refined = refineCandidateDepth4(candidate, modeProfile, sharedSeeds, ...)
    replace candidate's score with refined
  re-sort by total

refineCandidateDepth4(candidate):
  round1Points = pointsForRank(myDist, modeProfile)
  for s2 in sharedRound2Seeds:
    round2Subs = miniFp(round2Reduced, s2)
    round2Points = pointsForRank(myRound2Sub, round2Subs)
    for s3 in sharedRound3Seeds[s2]:
      round3Subs = miniFp(round3Reduced, s3)
      round3Points = ...
      for s4 in sharedRound4Seeds[s2][s3]:
        round4Subs = miniFp(round4Reduced, s4)
        round4Points = ...
        round5+Value = hungarianFutureValue(round5Reduced, ...)
  average outward (round4 → round3 → round2 → total)
  return round1Points + averagedFutureValue`}</pre>
      </Section>

      <Section title="Constants (current defaults)">
        <table class="w-full text-xs font-mono">
          <tbody class="divide-y divide-white/5">
            <ConstRow name="POOL_SIZE" value="10000" desc="Land-pool actual size (uniform on land)" />
            <ConstRow name="NUM_FUTURE_SAMPLES" value="2000" desc="Outer Hungarian samples (phase 1)" />
            <ConstRow name="INNER_HUNGARIAN_SAMPLES" value="100" desc="Inner Hungarian samples (phase 2 nests)" />
            <ConstRow name="MAX_ITERATIONS" value="10" desc="Phase-1 FP iteration cap (configurable in UI)" />
            <ConstRow name="INNER_FP_ITERATIONS" value="6" desc="Mini-FP iteration cap at every nested round" />
            <ConstRow name="LOOKAHEAD_DEPTH" value="4" desc="Rounds explicitly searched with FP" />
            <ConstRow name="REFINEMENT_K" value="8" desc="Top candidates refined in phase 2 (capped at eligible)" />
            <ConstRow name="ROUND2_SAMPLES" value="16" desc="CRN-shared round-2 seeds" />
            <ConstRow name="ROUND3_SAMPLES" value="10" desc="CRN-shared round-3 seeds (per round-2)" />
            <ConstRow name="ROUND4_SAMPLES" value="6" desc="CRN-shared round-4 seeds (per round-3)" />
          </tbody>
        </table>
      </Section>

      <Section title="Seed generation">
        <p>
          The seed pool is uniform-on-land points generated once per app load by the host generator's own
          "all land" draw (OpenStreetMap countries and coastline), so it matches where real targets come
          from. Pool generation uses mulberry32 with
          fixed seed <Code>1337</Code>. The sampling RNG inside the worker is also mulberry32, seeded by
          a <Code>samplingSeed</Code> parameter that the Recalculate button bumps to a fresh random integer.
        </p>
      </Section>

      <Section title="What we don't model">
        <ol class="list-decimal pl-5 space-y-1.5 text-xs">
          <li>
            <strong>Seed distribution = uniform on land.</strong> Real games may bias by population or
            region.
          </li>
          <li>
            <strong>Round-5+ opponents are smart but not strategic.</strong> They optimise their own
            roster but don't try to beat you. Exploitable in theory.
          </li>
          <li>
            <strong>My team plays with foresight in inner FP scoring.</strong> Asymmetric but consistent
            across candidates, so rankings remain meaningful.
          </li>
          <li>
            <strong>No nested opponent reasoning.</strong> No "I think you think I think..." beyond the
            current iteration of fictitious play.
          </li>
          <li>
            <strong>No tiebreakers modelled.</strong> Distance ties give both members the better rank.
          </li>
          <li>
            <strong>"Used member" = manually disabled.</strong> No separate "submitted in round N" flag.
          </li>
        </ol>
      </Section>

      <p class="text-xs text-text-muted/70 italic pt-2 border-t border-white/10">
        Source: <Code>src/lib/strategy/strategyWorker.ts</Code> and{' '}
        <Code>src/lib/strategy/precompute.ts</Code>. Full design history and the upgrade path beyond
        depth-4 (MC-CFR, Deep CFR) is in <Code>docs/group-mode-strategy.md</Code>.
      </p>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────
// Small presentational helpers
// ─────────────────────────────────────────────────────────────────────────

function Section(props: { title: string; children: JSX.Element }) {
  return (
    <section class="space-y-2">
      <h3 class="text-base font-semibold text-text-primary border-b border-white/10 pb-1">
        {props.title}
      </h3>
      {props.children}
    </section>
  );
}

function Code(props: { children: JSX.Element }) {
  return (
    <code class="px-1 py-0.5 rounded bg-bg-tertiary text-accent-orange text-[11px] font-mono">
      {props.children}
    </code>
  );
}

function ConstRow(props: { name: string; value: string; desc: string }) {
  return (
    <tr>
      <td class="py-1 pr-3 text-accent-orange whitespace-nowrap">{props.name}</td>
      <td class="py-1 pr-3 text-text-primary tabular-nums whitespace-nowrap">{props.value}</td>
      <td class="py-1 text-text-muted text-[10px]">{props.desc}</td>
    </tr>
  );
}

function Row(props: { r: string; m: string }) {
  return (
    <tr>
      <td class="py-1.5 pr-3 text-text-primary font-mono">{props.r}</td>
      <td class="py-1.5">{props.m}</td>
    </tr>
  );
}

function BadgeIcon(props: { kind: 'check' | 'wave' }) {
  return (
    <span
      class={`inline-block px-1.5 py-0.5 rounded text-[10px] font-mono ${
        props.kind === 'check'
          ? 'bg-accent-green/10 text-accent-green/80'
          : 'bg-accent-orange/10 text-accent-orange/80'
      }`}
    >
      {props.kind === 'check' ? '✓' : '~'}
    </span>
  );
}
