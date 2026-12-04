/**
 * AirgapBadge — the always-visible "you are offline" indicator for the verify
 * pages. Shown the moment there's no connection, regardless of how far away the
 * draw is, so a cautious verifier can SEE the page isn't talking to the internet.
 * Deliberately reassuring rather than alarming: airgap is a feature here.
 */
export function AirgapBadge() {
  return (
    <div class="flex items-center gap-2.5 px-3 py-2 rounded-lg bg-accent-purple/10 border border-accent-purple/30">
      <span class="relative flex h-2.5 w-2.5 flex-shrink-0">
        <span class="animate-ping absolute inline-flex h-full w-full rounded-full bg-accent-purple opacity-40" />
        <span class="relative inline-flex rounded-full h-2.5 w-2.5 bg-accent-purple" />
      </span>
      <div class="min-w-0">
        <div class="text-xs font-semibold text-accent-purple uppercase tracking-wide">Airgap mode</div>
        <div class="text-[11px] text-text-muted">No connection — this page isn't sending or receiving anything. Everything runs locally.</div>
      </div>
    </div>
  );
}
