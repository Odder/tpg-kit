import { A } from '@solidjs/router';
import { link } from '@tpg-kit/shell';
import { Show } from 'solid-js';

/** A link to another tool's page (link()); null where the site doesn't ship that tool: the label alone. */
function RouteLink(props: { href: string | null; label: string }) {
  return (
    <Show when={props.href} fallback={props.label}>
      {(href) => (
        <A
          href={href()}
          class="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-medium
             bg-white/5 border border-white/10 text-text-primary
             hover:bg-white/10 hover:border-white/20 transition-all"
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

function FeatureCard(props: {
  id: string;
  title: string;
  borderClass: string;
  badge?: string;
  badgeClass?: string;
  links: Array<{ href: string | null; label: string }>;
  children: any;
  footer?: any;
}) {
  return (
    <div
      id={props.id}
      data-section
      class={`rounded-xl border border-white/10 bg-bg-secondary p-6 space-y-4 border-l-4 ${props.borderClass}`}
    >
      <div class="flex items-center gap-3">
        <h3 class="text-lg font-semibold text-text-primary">{props.title}</h3>
        {props.badge && (
          <span class={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider ${props.badgeClass}`}>
            {props.badge}
          </span>
        )}
      </div>

      <div class="text-sm text-text-secondary leading-relaxed space-y-3">
        {props.children}
      </div>

      {props.links.length > 0 && (
        <div class="flex flex-wrap gap-2">
          {props.links.map((link) => (
            <RouteLink href={link.href} label={link.label} />
          ))}
        </div>
      )}

      {props.footer}
    </div>
  );
}

export function FeaturesSection() {
  return (
    <div class="space-y-6">
      <div>
        <h2 id="features" data-section class="text-2xl font-bold text-text-primary">
          Features
        </h2>
        <p class="text-text-secondary mt-1">
          Everything the tool can do, explained.
        </p>
      </div>

      {/* Closest */}
      <FeatureCard
        id="closest"
        title="Closest"
        borderClass="border-l-accent-orange"
        links={[
          { href: link('proximity:analysis'), label: 'Proximity' },
          { href: link('proximity:closest-single'), label: 'Classic Closest > Single' },
          { href: link('proximity:closest-multi'), label: 'Classic Closest > Multi' },
        ]}
      >
        <p>
          Find which of your locations is <strong class="text-text-primary">closest</strong> to a given target.
          In <strong class="text-text-primary">Proximity</strong>, keep scoring on Closest, load your dataset
          (from a user profile or CSV), set a target coordinate, and instantly see your points ranked by distance.
        </p>
        <p>
          Turn on the <strong class="text-text-primary">Voronoi layer</strong> to visualise "ownership" —
          see which region of the map each of your points covers. This makes it easy to spot gaps in your
          coverage.
        </p>
        <p>
          Add more players to compare who has the closest point. Great for head-to-head Voronoi
          comparisons and scouting. The previous pages stay available under <strong class="text-text-primary">Analysis → Classic</strong>.
        </p>
      </FeatureCard>

      {/* Midpoint */}
      <FeatureCard
        id="midpoint"
        title="Midpoint"
        borderClass="border-l-accent-blue"
        links={[
          { href: link('proximity:analysis'), label: 'Proximity' },
          { href: link('proximity:midpoint-cities'), label: 'Cities' },
          { href: link('proximity:midpoint-single'), label: 'Classic Midpoint > Single' },
          { href: link('proximity:midpoint-multi'), label: 'Classic Midpoint > Multi' },
        ]}
      >
        <p>
          Find the <strong class="text-text-primary">best midpoint</strong> between two lists of locations.
          In <strong class="text-text-primary">Proximity</strong>, switch scoring to Midpoint, load both team
          members' locations, set a target, and the tool will find which pair of points produces a midpoint
          closest to the target.
        </p>
        <p>
          Enable the <strong class="text-text-primary">Midpoints layer</strong> to see all possible midpoints
          on the map. Enable the <strong class="text-text-primary">Reflections (Ideal) layer</strong> to see
          where each player's ideal partner location would be — the reflection of each point across the target.
        </p>
        <p>
          Use <strong class="text-text-primary">Cities</strong> to explore which real-world cities
          are plausible candidates for a good score in a given round. Great for scouting new locations.
        </p>
        <p>
          Use <strong class="text-text-primary">Midpoint {'>'} Tools</strong> to toy around with reflections and
          midpoints manually — pick any two points and see their geometry.
        </p>
      </FeatureCard>

      {/* CSV Editor */}
      <FeatureCard
        id="csv-editor"
        title="CSV Editor"
        borderClass="border-l-accent-green"
        links={[{ href: link('csv:editor'), label: 'CSV Editor' }]}
      >
        <p>
          Keep your datasets of coordinates in one place. Drop in a CSV, KML or GeoJSON file, paste a table or a
          Google Maps link, or start from a player's points. I work out which columns are the position and the
          name, and you can change that whenever you like. Every column you bring in is kept, and export writes it
          all back out.
        </p>
        <p>
          Add points by right-clicking the map or pasting coordinates (press <strong class="text-text-primary">P</strong>),
          drag them to move them, and clean up with the No location, Duplicates and Unnamed filters. Big sheets
          are fine: 200,000 points stay smooth. Link a dataset to a tracker player and your submissions merge in
          and stay up to date, or publish it as your My CSV and edits go live.
        </p>
        <p>
          <strong class="text-text-primary">One-way sync:</strong> When you pick a dataset on other pages, edits
          you make in the CSV Editor show up there automatically. Changes you make on other pages (like adding a
          point via right-click to experiment) don't sync back, so your dataset stays clean while you play around.
        </p>
      </FeatureCard>

      {/* Right Click */}
      <FeatureCard
        id="right-click"
        title="Right Click"
        borderClass="border-l-accent-purple"
        badge="Essential"
        badgeClass="bg-accent-purple/20 text-accent-purple"
        links={[]}
      >
        <p>
          Right-clicking is <strong class="text-text-primary">the main way to interact with the map</strong>.
          Almost everything has a right-click menu with relevant actions.
        </p>
        <div class="space-y-2 pl-1">
          <div class="flex gap-2">
            <span class="text-text-muted flex-shrink-0">Map</span>
            <span class="text-white/10">—</span>
            <span>See the coordinates of any point on the map. Add it to a dataset, copy it, or open it in Google Maps.</span>
          </div>
          <div class="flex gap-2">
            <span class="text-text-muted flex-shrink-0">Source point</span>
            <span class="text-white/10">—</span>
            <span>See info about the point, ignore or include it, filter results by it.</span>
          </div>
          <div class="flex gap-2">
            <span class="text-text-muted flex-shrink-0">Midpoint</span>
            <span class="text-white/10">—</span>
            <span>See which two source points formed this midpoint and their distances.</span>
          </div>
          <div class="flex gap-2">
            <span class="text-text-muted flex-shrink-0">Reflection</span>
            <span class="text-white/10">—</span>
            <span>See which source point this is a reflection of and the ideal partner location.</span>
          </div>
          <div class="flex gap-2">
            <span class="text-text-muted flex-shrink-0">Voronoi region</span>
            <span class="text-white/10">—</span>
            <span>See which point owns this region and how far it is from the target.</span>
          </div>
        </div>
        <p class="text-accent-purple/80 text-xs font-medium mt-2">
          Tip: When in doubt, right-click it. There's probably an action for it.
        </p>
      </FeatureCard>

      {/* Layers */}
      <FeatureCard
        id="layers"
        title="Layers"
        borderClass="border-l-accent-yellow"
        links={[]}
        footer={
          <img
            src="/images/layers.png"
            alt="Layers panel showing toggles for Target, Source Points, Midpoints, Connection Paths, Voronoi Regions, and Ideal Positions"
            class="rounded-lg border border-white/10 max-w-[240px] mt-4"
            loading="lazy"
          />
        }
      >
        <p>
          Every map page has a <strong class="text-text-primary">Layers</strong> button (bottom-left of the map).
          Toggle which elements are visible: points, midpoints, arcs, voronoi regions, reflections, and more.
        </p>
        <p>
          Some layers have <strong class="text-text-primary">sub-settings</strong> — click the gear icon next to
          a layer to adjust things like the number of results shown or rendering modes. This lets you tune the
          map for performance on large datasets or focus on specific details.
        </p>
      </FeatureCard>

      {/* Simulator */}
      <FeatureCard
        id="simulator"
        title="Simulator"
        borderClass="border-l-accent-red"
        links={[
          { href: link('proximity:midpoint-multi'), label: 'Classic Midpoint > Multi' },
          { href: link('proximity:closest-multi'), label: 'Classic Closest > Multi' },
        ]}
      >
        <p>
          The <strong class="text-text-primary">Simulator</strong> runs hundreds of randomised game rounds
          to estimate how teams or players would perform on average. It's available on the classic Multi pages
          (<strong class="text-text-primary">Analysis → Classic</strong>).
        </p>
        <p>
          Choose a simulation mode (Team TPG, Coverage, Distance, Gauntlet), set the number of games, and
          hit <strong class="text-text-primary">Run Simulation</strong>. You'll get stats like average position,
          average points, win rate, and a position distribution breakdown for each team or player.
        </p>
        <p>
          This is great for answering questions like <em>"who actually has the best dataset overall?"</em> rather
          than just for a single target.
        </p>
      </FeatureCard>
    </div>
  );
}
