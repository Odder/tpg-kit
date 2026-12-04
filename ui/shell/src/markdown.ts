/**
 * Markdown (with `$…$` / `$$…$$` maths) → sanitized HTML.
 *
 * Everything heavy — the Markdown parser, the katex extension and its
 * stylesheet, the sanitizer — is imported on demand, so a view that never
 * renders maths never pays for it. Shared by the leaderboard Rules tab and the
 * Pinpoint "show me the maths" modal.
 */

// DOMPurify hooks are global; install the new-tab link hook exactly once.
let hookInstalled = false;

export async function renderMathMarkdown(md: string): Promise<string> {
  const [{ Marked }, katexExt, dompurify] = await Promise.all([
    import('marked'),
    import('marked-katex-extension'),
    import('dompurify'),
    import('katex/dist/katex.min.css'),
  ]);
  const DOMPurify = dompurify.default;
  if (!hookInstalled) {
    DOMPurify.addHook('afterSanitizeAttributes', (node) => {
      if (node instanceof Element && node.tagName === 'A') {
        node.setAttribute('target', '_blank');
        node.setAttribute('rel', 'noopener noreferrer');
      }
    });
    hookInstalled = true;
  }
  // The katex extension tokenises maths BEFORE Markdown, so LaTeX underscores /
  // backslashes aren't mangled as emphasis / escapes. `output: 'html'` keeps
  // the markup to styled spans (no MathML) that DOMPurify passes through.
  const marked = new Marked();
  marked.use(katexExt.default({ throwOnError: false, output: 'html' }));
  const raw = marked.parse(md, { async: false }) as string;
  return DOMPurify.sanitize(raw);
}
