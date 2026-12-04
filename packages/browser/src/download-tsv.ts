// downloadTSV, the browser half of the leaderboard formatters. The rest is @tpg-kit/format's.

export function downloadTSV(content: string, filename: string): void {
  const blob = new Blob([content], { type: 'text/tab-separated-values' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
