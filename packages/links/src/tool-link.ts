/**
 * Where a GENERATED "open this in the tool" link points — the one choke point
 * behind the `analysisLinks` flag, which the app passes in as an option.
 *
 * Off (today): the matching classic page, which takes its scoring mode from
 * the route — /closest/* or /midpoint/*, single for a target-only link, multi
 * for one carrying a field. On: /analysis/proximity, which reads the same
 * link format and takes the mode from `sc=`.
 *
 * Links a person follows on purpose (the classic pages' "Open this there →",
 * Analysis's own ?s= shares) don't come through here — they mean the new page.
 */
import { encodeURLState, type URLState } from './url-state';

/** Which classic page fits: `single` for one dataset, `multi` for a field. */
export type ToolShape = 'single' | 'multi';

/** Where generated links open: the app passes its `analysisLinks` flag. */
export interface ToolLinkOptions {
  /** On: /analysis/proximity, carrying sc=. Off (the default, as shipped): the classic page. */
  analysisLinks?: boolean;
}

export function toolPath(state: URLState, shape: ToolShape, options: ToolLinkOptions = {}): string {
  if (options.analysisLinks) return `/analysis/proximity${encodeURLState(state)}`;
  const section = (state.scoring ?? 'closest') === 'midpoint' ? '/midpoint' : '/closest';
  // The classic route already says which scoring mode it is.
  const { scoring: _mode, ...classic } = state;
  return `${section}/${shape}${encodeURLState(classic)}`;
}
