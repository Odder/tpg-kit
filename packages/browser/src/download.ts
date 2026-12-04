// downloadBlob and downloadFile, the browser half of the host's formatters. The rest is
// @tpg-kit/format's. Pinpoint's annotate.ts has a downloadBlob of its own (no append, a delayed
// revoke), kept as it is in @tpg-kit/browser/photos.

// ─── Download helper ─────────────────────────────────────────

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function downloadFile(content: string, filename: string, mime: string): void {
  downloadBlob(new Blob([content], { type: mime }), filename);
}
