// One-line disclaimer used on the Community Library and detail pages.
//
// Sets expectations: community CSVs are user-uploaded and not vetted, but
// they're maintained by the players themselves so they tend to be the most
// up-to-date source.

export function DisclaimerBanner() {
  return (
    <div class="flex items-start gap-3 px-4 py-3 rounded-lg border border-accent-orange/30 bg-accent-orange/5 text-sm text-text-secondary">
      <svg class="w-5 h-5 flex-shrink-0 text-accent-orange mt-0.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path
          stroke-linecap="round"
          stroke-linejoin="round"
          stroke-width="2"
          d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z"
        />
      </svg>
      <p>These come straight from other players — so mistakes happen. The flip side: people maintain their own files, so they're usually fresher.</p>
    </div>
  );
}
