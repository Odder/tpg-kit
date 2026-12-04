// The Rules tab's renderer in the board's equivalence cases (as Pinpoint's): renderMathMarkdown as a
// probe that hands back the Markdown it was given, escaped, in one <pre>. So the recording pins what
// the tab hands the renderer and where it shows it, not the renderer, which is
// @tpg-kit/shell/markdown's (with goldens of its own). board.equivalence.test.tsx puts it in for
// @tpg-kit/shell/markdown.
const escape = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export async function renderMathMarkdown(md: string): Promise<string> {
  return `<pre data-probe="renderMathMarkdown">${escape(md)}</pre>`;
}
