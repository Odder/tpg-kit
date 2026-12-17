/** One of a few ways to go, side by side: what it is, and what it means. */
export function WayButton(props: { active: boolean; label: string; blurb: string; onClick: () => void }) {
  return (
    <button
      type="button"
      class={`text-left px-3 py-2 rounded-lg border transition-colors ${
        props.active ? 'border-accent-blue/60 bg-accent-blue/10' : 'border-white/10 bg-white/5 hover:bg-white/10'
      }`}
      aria-pressed={props.active ? 'true' : 'false'}
      onClick={() => props.onClick()}
    >
      <div class="text-xs font-medium text-text-primary">{props.label}</div>
      <div class="text-[10px] text-text-muted mt-0.5">{props.blurb}</div>
    </button>
  );
}
