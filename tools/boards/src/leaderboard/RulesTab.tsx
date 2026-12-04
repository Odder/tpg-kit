// Rules tab — the competition's rules, published from the host's Setup page.
// Two shapes: inline Markdown (rendered to sanitized HTML) or a link to a Google
// Doc (a button that opens it in a new tab). The Markdown/katex renderer is
// loaded on demand so it never weighs on the rest of the board.

import { createMemo, createResource, Match, Show, Switch } from 'solid-js';
import type { LeaderboardSnapshot } from '@tpg-kit/board';
import { renderMathMarkdown } from '@tpg-kit/shell/markdown';
import { SectionLabel } from './parts';

export function RulesTab(props: { snapshot: LeaderboardSnapshot }) {
  const rules = createMemo(() => props.snapshot.rules);
  const linkUrl = () => {
    const r = rules();
    return r?.kind === 'link' ? r.url : null;
  };
  const markdown = () => {
    const r = rules();
    return r?.kind === 'markdown' ? r.markdown : null;
  };
  const [html] = createResource(markdown, renderMathMarkdown);

  return (
    <div class="lb-reveal" style={{ '--lb-delay': '140ms' }}>
      <Switch>
        {/* A Google Doc — a button out. */}
        <Match when={linkUrl()}>
          {(url) => (
            <div class="lb-panel p-8 text-center space-y-3 max-w-lg mx-auto">
              <SectionLabel class="justify-center">Rules</SectionLabel>
              <p class="text-sm text-text-secondary">The rules for this competition live in a Google Doc.</p>
              <a class="lb-analyse inline-flex" href={url()} target="_blank" rel="noopener noreferrer">
                Open the rules ↗
              </a>
            </div>
          )}
        </Match>

        {/* Inline markdown — rendered here. */}
        <Match when={rules()?.kind === 'markdown'}>
          <div class="lb-panel p-5 md:p-8 max-w-3xl mx-auto">
            <Show
              when={!html.loading}
              fallback={
                <div class="flex items-center justify-center py-10 gap-3 text-text-secondary">
                  <div class="animate-spin w-4 h-4 border-2 border-accent-blue border-t-transparent rounded-full" />
                  <span class="text-sm">Rendering rules…</span>
                </div>
              }
            >
              <div class="lb-prose" innerHTML={html() ?? ''} />
            </Show>
          </div>
        </Match>
      </Switch>
    </div>
  );
}
