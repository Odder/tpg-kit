import { createSignal } from 'solid-js';

interface ExportButtonsProps {
  onCopy: () => Promise<boolean>;
  onDownload: () => void;
}

export function ExportButtons(props: ExportButtonsProps) {
  const [copied, setCopied] = createSignal(false);

  async function handleCopy(e: MouseEvent) {
    e.stopPropagation();
    const ok = await props.onCopy();
    if (ok) {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  }

  function handleDownload(e: MouseEvent) {
    e.stopPropagation();
    props.onDownload();
  }

  return (
    <div class="flex items-center gap-1">
      {/* Copy to clipboard */}
      <button class="p-1 rounded text-text-muted hover:text-text-primary hover:bg-white/10 transition-colors" onClick={handleCopy} title="Copy to clipboard">
        {copied() ? (
          <svg class="w-3.5 h-3.5 text-accent-green" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 13l4 4L19 7" />
          </svg>
        ) : (
          <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <rect x="9" y="9" width="13" height="13" rx="2" stroke-width="2" />
            <path stroke-width="2" d="M5 15H4a2 2 0 01-2-2V4a2 2 0 012-2h9a2 2 0 012 2v1" />
          </svg>
        )}
      </button>

      {/* Download TSV */}
      <button class="p-1 rounded text-text-muted hover:text-text-primary hover:bg-white/10 transition-colors" onClick={handleDownload} title="Download as TSV">
        <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 5v14m0 0l-6-6m6 6l6-6" />
          <path stroke-linecap="round" stroke-width="2" d="M4 19h16" />
        </svg>
      </button>
    </div>
  );
}
