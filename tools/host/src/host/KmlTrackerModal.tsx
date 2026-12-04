import { createSignal } from 'solid-js';
import { Modal } from '@tpg-kit/ui';
import { Button } from '@tpg-kit/ui';
import { siteApi } from '@tpg-kit/shell/api';
import { trackerSheetUrl } from '@tpg-kit/shell/tracker';
import { copyToClipboard } from '@tpg-kit/browser';

// A board's combined-rounds KML on the site's Worker (the site client's leaderboards.kmlUrl).
const leaderboardKmlUrl = (slug: string) => siteApi().leaderboards.kmlUrl(slug);

/**
 * Instructions for wiring a published board's combined-rounds KML into the
 * trackers sheet. Adding the `.kml` link to a sheet row's "Link" column means the
 * next Tracker import treats this leaderboard like any other My Maps game — its
 * per-round submissions flow straight into the player index.
 */
export function KmlTrackerModal(props: { isOpen: boolean; onClose: () => void; slug: string }) {
  const kmlUrl = () => leaderboardKmlUrl(props.slug);

  const [copied, setCopied] = createSignal(false);
  async function copyLink() {
    if (await copyToClipboard(kmlUrl())) {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    }
  }

  return (
    <Modal isOpen={props.isOpen} onClose={props.onClose} title="Add this board to the Tracker" size="md">
      <div class="px-4 md:px-6 py-4 space-y-4">
        <p class="text-sm text-text-secondary">
          This board publishes a combined-rounds KML — one layer per round, holding every submission. Drop its link into the trackers sheet and future imports
          pick up these results automatically, just like any other My Maps game.
        </p>

        {/* The KML link to paste */}
        <div>
          <label class="text-[11px] text-text-muted">Board KML link</label>
          <div class="flex items-stretch gap-2 mt-1">
            <input
              readonly
              value={kmlUrl()}
              class="flex-1 min-w-0 px-3 py-2 rounded-lg bg-bg-tertiary border border-white/10 text-sm text-text-primary font-mono"
              onFocus={(e) => e.currentTarget.select()}
            />
            <Button variant="primary" size="sm" onClick={copyLink}>
              {copied() ? 'Copied!' : 'Copy'}
            </Button>
          </div>
        </div>

        {/* Steps */}
        <ol class="space-y-2 text-sm text-text-secondary list-decimal list-inside">
          <li>
            Open the{' '}
            <a href={trackerSheetUrl()} target="_blank" rel="noopener" class="text-accent-blue hover:underline">
              trackers sheet
            </a>
            .
          </li>
          <li>Add a new row for this competition (or reuse an existing one).</li>
          <li>
            Paste the link above into that row's <span class="font-medium text-text-primary">“Link”</span> column.
          </li>
          <li>Next time you run a Tracker import, this board's submissions come along for the ride.</li>
        </ol>

        <p class="text-[11px] text-text-muted">The link always serves the board's latest published rounds — re-publish to refresh what the Tracker sees.</p>
        <p class="text-[11px] text-text-muted">
          A board in a Discord server is members-only, and so is its link: the Tracker import signs in for you, so members get it, but a tool that opens the
          link without signing in won't. Running a service that reads these? Ask me for a service key.
        </p>

        <div class="flex justify-end pt-1">
          <Button variant="ghost" size="sm" onClick={props.onClose}>
            Done
          </Button>
        </div>
      </div>
    </Modal>
  );
}
