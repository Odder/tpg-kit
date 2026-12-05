// A link to another tool's page (D45's amendment), at the path `services.link(…)` gave. With a path it
// is the router's <A>, with every other prop passed on.
// With null (the site doesn't ship that tool) it is the same children without the anchor: it keeps
// the text and doesn't hide it.
//
// The widgets' nine internal links go through it: the tracker import from DataSourcePicker,
// UserSearch and DatasetsPlayers; CommunityCsvCard's details; PublishFromEditorPicker's editor;
// OverviewCard for GameCard; the player pages from RoundLeaderboard and StandingsTable (twice).
import { A, type AnchorProps } from '@solidjs/router';
import type { JSX } from '@solidjs/web';
import { Show, splitProps } from 'solid-js';

export interface InternalLinkProps extends Omit<AnchorProps, 'href'> {
  /** The page's path, from `services.link(…)`; null when the site doesn't ship that tool. */
  href: string | null;
  /**
   * What holds the children without the link. `'div'`, for a link that is a row or a card: a div with
   * the link's class, classList, style and title, so the layout stays. Left out (a link in a sentence,
   * or one that looks like a button), the children stand alone: the text, unstyled.
   */
  as?: 'div';
}

/** `<A href>`, or, when `href` is null, the same children without the anchor. */
export function InternalLink(props: InternalLinkProps): JSX.Element {
  const [own, rest] = splitProps(props, ['href', 'as']);
  return (
    <Show
      when={own.href}
      fallback={
        own.as === 'div' ? (
          <div class={rest.class} classList={rest.classList} style={rest.style} title={rest.title}>
            {rest.children}
          </div>
        ) : (
          rest.children
        )
      }
    >
      {(href) => <A {...rest} href={href()} />}
    </Show>
  );
}
