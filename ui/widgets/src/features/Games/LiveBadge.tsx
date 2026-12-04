interface LiveBadgeProps {
  label?: string;
  class?: string;
}

/** A pulsing "● LIVE" badge for games/seasons with an ongoing round. */
export function LiveBadge(props: LiveBadgeProps) {
  return (
    <span
      class={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[11px] font-semibold uppercase tracking-wide bg-accent-red/15 text-accent-red border border-accent-red/30 ${props.class ?? ''}`}
    >
      <span class="relative flex h-2 w-2">
        <span class="animate-ping absolute inline-flex h-full w-full rounded-full bg-accent-red opacity-75" />
        <span class="relative inline-flex rounded-full h-2 w-2 bg-accent-red" />
      </span>
      {props.label ?? 'Live'}
    </span>
  );
}

/** A calm blue "● SOON" badge for a game that's live but hasn't played its
 *  first round yet — running, nothing to watch quite yet. */
export function SoonBadge(props: { class?: string }) {
  return (
    <span
      class={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[11px] font-semibold uppercase tracking-wide bg-accent-blue/15 text-accent-blue border border-accent-blue/30 ${props.class ?? ''}`}
    >
      <span class="relative flex h-2 w-2">
        <span class="animate-ping absolute inline-flex h-full w-full rounded-full bg-accent-blue opacity-60" />
        <span class="relative inline-flex rounded-full h-2 w-2 bg-accent-blue" />
      </span>
      Soon
    </span>
  );
}
