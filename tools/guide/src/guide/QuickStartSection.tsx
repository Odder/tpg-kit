import { A } from '@solidjs/router';
import { link } from '@tpg-kit/shell';
import { Show } from 'solid-js';

/** A link to another tool's page (link()); null where the site doesn't ship that tool: the label alone. */
function RouteLink(props: { href: string | null; label: string; color?: string }) {
  return (
    <Show when={props.href} fallback={props.label}>
      {(href) => (
        <A
          href={href()}
          class={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-medium
              bg-white/5 border border-white/10 text-text-primary
              hover:bg-white/10 hover:border-white/20 transition-all`}
        >
          {props.label}
          <svg class="w-3 h-3 opacity-50" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 5l7 7-7 7" />
          </svg>
        </A>
      )}
    </Show>
  );
}

function StepItem(props: { number: number; children: any }) {
  return (
    <div class="flex gap-3 items-start">
      <span class="flex-shrink-0 w-6 h-6 rounded-full bg-white/10 text-text-secondary text-xs font-bold flex items-center justify-center mt-0.5">
        {props.number}
      </span>
      <div class="text-sm text-text-secondary leading-relaxed">{props.children}</div>
    </div>
  );
}

function PlayStyleCard(props: {
  title: string;
  subtitle: string;
  accent: string;
  borderClass: string;
  bgClass: string;
  textClass: string;
  children: any;
}) {
  return (
    <div class={`rounded-xl border ${props.borderClass} ${props.bgClass} p-6 space-y-4`}>
      <div>
        <h3 class={`text-lg font-semibold ${props.textClass}`}>{props.title}</h3>
        <p class="text-sm text-text-secondary mt-1">{props.subtitle}</p>
      </div>
      {props.children}
    </div>
  );
}

export function QuickStartSection() {
  return (
    <div class="space-y-6">
      <div>
        <h2 id="quick-start" data-section class="text-2xl font-bold text-text-primary">
          Quick Start
        </h2>
        <p class="text-text-secondary mt-1">
          Pick the game mode you play and follow the steps.
        </p>
      </div>

      {/* Normal TPG */}
      <PlayStyleCard
        title="Normal TPG"
        subtitle="You have a list of locations and want to find the best one for a given target."
        accent="orange"
        borderClass="border-accent-orange/20"
        bgClass="bg-accent-orange/5"
        textClass="text-accent-orange"
      >
        <div class="space-y-3">
          <StepItem number={1}>
            Go to <RouteLink href={link('proximity:analysis')} label="Proximity" />, keep scoring on <strong class="text-text-primary">Closest</strong>, load your dataset, and set your target location.
          </StepItem>
          <StepItem number={2}>
            Turn on the <strong class="text-text-primary">Voronoi</strong> layer to see which areas each of your points covers on the map.
          </StepItem>
          <StepItem number={3}>
            Add other players (search them, or paste a Discord thread or a list of names) to compare how your dataset stacks up.
          </StepItem>
        </div>
        <div class="pt-2 flex flex-wrap gap-2">
          <RouteLink href={link('proximity:analysis')} label="Proximity" />
        </div>
      </PlayStyleCard>

      {/* Team TPG */}
      <PlayStyleCard
        title="Team TPG"
        subtitle="You and a teammate each have locations. You want to find the best pair whose midpoint is closest to the target."
        accent="blue"
        borderClass="border-accent-blue/20"
        bgClass="bg-accent-blue/5"
        textClass="text-accent-blue"
      >
        <div class="space-y-3">
          <StepItem number={1}>
            Go to <RouteLink href={link('proximity:analysis')} label="Proximity" />, switch scoring to <strong class="text-text-primary">Midpoint</strong>, load both players' datasets, and set the target.
          </StepItem>
          <StepItem number={2}>
            Turn on the <strong class="text-text-primary">Midpoints</strong> layer to see all possible midpoints, and the <strong class="text-text-primary">Ideal positions</strong> layer to see each player's ideal partner locations.
          </StepItem>
          <StepItem number={3}>
            Check <RouteLink href={link('proximity:midpoint-cities')} label="Cities" /> to see which real cities make good candidate midpoints for a given round.
          </StepItem>
          <StepItem number={4}>
            Add other teams (paste two columns, one team per row) to compare your team against theirs. <strong class="text-text-primary">Simulations</strong> still live in <RouteLink href={link('proximity:midpoint-multi')} label="Classic Midpoint > Multi" />.
          </StepItem>
        </div>
        <div class="pt-2 flex flex-wrap gap-2">
          <RouteLink href={link('proximity:analysis')} label="Proximity" />
          <RouteLink href={link('proximity:midpoint-cities')} label="Cities" />
        </div>
      </PlayStyleCard>

      {/* TPG League */}
      <PlayStyleCard
        title="TPG League"
        subtitle="Multiple players compete. You want to find the best locations across all participants."
        accent="purple"
        borderClass="border-accent-purple/20"
        bgClass="bg-accent-purple/5"
        textClass="text-accent-purple"
      >
        <div class="space-y-3">
          <StepItem number={1}>
            Go to <RouteLink href={link('proximity:analysis')} label="Proximity" /> and add all competing players: search them, or paste the round's Discord thread or a list of names. Keep one <strong class="text-text-primary">setup</strong> per TPG; the name at the top of the panel switches between them.
          </StepItem>
          <StepItem number={2}>
            Compare results side-by-side to find which players have the strongest locations for a given target.
          </StepItem>
        </div>
        <div class="pt-2 flex flex-wrap gap-2">
          <RouteLink href={link('proximity:analysis')} label="Proximity" />
        </div>
      </PlayStyleCard>
    </div>
  );
}
