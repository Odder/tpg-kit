// The maths modal's renderer in Pinpoint's equivalence cases: renderMathMarkdown as a
// probe that hands back the Markdown it was given, escaped, in one <pre>. So the recording pins the
// derivation the modal builds from the solve (every formula and number in it), not the renderer,
// which is @tpg-kit/shell/markdown's (with goldens of its own). pinpoint.equivalence.test.tsx puts it
// in for @tpg-kit/shell/markdown.
const escape = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export async function renderMathMarkdown(md: string): Promise<string> {
  return `<pre data-probe="renderMathMarkdown">${escape(md)}</pre>`;
}
