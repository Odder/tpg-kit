import { createSignal, Show } from 'solid-js';
import { isSheetUrl, SHARE_HINT } from '@tpg-kit/import';
import type { DatasetEditor } from './editor';

/** "Google Sheet, kept in sync" — paste a link, get a dataset that follows it. */
export function SheetLinkPanel(props: { ed: DatasetEditor; checkColumns?: boolean; onDone: () => void }) {
  const ed = props.ed;
  const [url, setUrl] = createSignal('');
  const valid = () => isSheetUrl(url());
  let field!: HTMLInputElement;

  /** Submit: the link the field holds, read from the field (the keystroke before it may not have flushed). */
  async function submit(e: Event) {
    e.preventDefault();
    const link = field.value;
    if (!isSheetUrl(link) || ed.sheetBusy()) return;
    if (await ed.importSheet(link, { checkColumns: props.checkColumns })) props.onDone();
  }

  return (
    <form class="px-4 md:px-6 pb-5 space-y-3" onSubmit={submit}>
      <p class="text-sm text-text-secondary">
        Keep editing the sheet as you always do, then press Refresh here or on My CSV to bring its changes in. You can still edit, add and delete here: what you
        change stays yours, and rows you delete don't come back.
      </p>
      <label class="block space-y-1">
        <span class="text-xs text-text-muted">Sheet link</span>
        <input
          class="w-full bg-bg-tertiary border border-white/10 rounded-lg px-3 py-2 text-sm font-mono text-text-primary placeholder:text-text-muted focus:outline-none focus:border-accent-green/60"
          placeholder="https://docs.google.com/spreadsheets/d/…"
          value={url()}
          onInput={(e) => setUrl(e.currentTarget.value)}
          ref={(el) => {
            field = el;
            queueMicrotask(() => el.focus());
          }}
        />
      </label>
      <Show when={url().trim() && !valid()}>
        <p class="text-xs text-accent-orange">That doesn't look like a Google Sheets link.</p>
      </Show>
      <p class="text-xs text-text-muted">{SHARE_HINT} The tab you're looking at when you copy the link is the one I read.</p>
      <div class="flex items-center justify-end gap-2 pt-1">
        <button type="button" class="px-3 py-2 rounded-lg text-sm text-text-secondary hover:text-text-primary" onClick={() => props.onDone()}>
          Cancel
        </button>
        <button
          type="submit"
          class="px-3.5 py-2 rounded-lg text-sm font-semibold bg-accent-green text-bg-primary disabled:opacity-50"
          disabled={!valid() || ed.sheetBusy()}
        >
          {ed.sheetBusy() ? 'Reading the sheet…' : 'Create linked dataset'}
        </button>
      </div>
    </form>
  );
}
