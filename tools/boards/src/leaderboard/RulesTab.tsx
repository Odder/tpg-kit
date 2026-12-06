// Rules tab — the competition's rules, published from the host's Setup page.
// Two shapes: inline Markdown (rendered to sanitized HTML) or a link to a Google
// Doc (a button that opens it in a new tab). The Markdown/katex renderer is
// loaded on demand so it never weighs on the rest of the board.

import { createMemo, Loading, Match, Switch } from 'solid-js';
import type { LeaderboardSnapshot } from '@tpg-kit/board';
import { renderMathMarkdown } from '@tpg-kit/shell/markdown';
import { SectionLabel } from './parts';

export function RulesTab(props: { snapshot: LeaderboardSnapshot }) {
  const rules = createMemo(() => props.snapshot.rules);
  const linkUrl = () => {
    const r = rules();
    return r?.kind === 'link' ? r.url : null;
  };
  const markdown = createMemo(() => {
    const r = rules();
    return r?.kind === 'markdown' ? r.markdown : null;
  });
  // The rules rendered: asked for when there are some, and waited for under the <Loading> where they
  // show. A renderer that can't load (it's fetched with the first rules) is caught here and warned
  // about: the panel stays empty, where an error left in the memo would stop Solid.
  const html = createMemo(() => {
    const md = markdown();
    if (md === null) return '';
    return renderMathMarkdown(md).catch((e) => {
      console.warn('[boards] the rules failed to render:', e);
      return '';
    });
  });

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
            {/* `on`: other rules show the line again, as rendering them always did. */}
            <Loading
              on={markdown()}
              fallback={
                <div class="flex items-center justify-center py-10 gap-3 text-text-secondary">
                  <div class="animate-spin w-4 h-4 border-2 border-accent-blue border-t-transparent rounded-full" />
                  <span class="text-sm">Rendering rules…</span>
                </div>
              }
            >
              <div class="lb-prose" innerHTML={html()} />
            </Loading>
          </div>
        </Match>
      </Switch>
    </div>
  );
}
