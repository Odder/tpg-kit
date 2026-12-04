/**
 * Where a redirect to `to` sends someone who is at `from`: the target path with the current
 * query string and hash kept, so old links keep their payload (`?s=` shares, `#` anchors).
 * `search` and `hash` are as `location` has them: empty, or starting with `?` and `#`.
 */
export function redirectHref(to: string, from: { search: string; hash: string }): string {
  return `${to}${from.search}${from.hash}`;
}
