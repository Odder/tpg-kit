# @tpg-kit/tool-guide

The Guide: how to use the tools, a quick start and then the features one by one.

Its package entry is its manifest, `src/tool.ts` ([D22](../../docs/decisions.md#d22-a-tools-package-entry-is-its-manifest-2026-11-12)):
its route, name and status.

- `guide`: `/guide` (unlisted: no nav entry; the pages link to it).

## The page

`src/Guide.tsx` and its two sections, `src/guide/QuickStartSection.tsx` and `src/guide/FeaturesSection.tsx`.

- **Links into other tools go through the shell's `link()`** (D45's amendment): its 19 links, 18 into
  proximity (`proximity:analysis`, `closest-single`, `closest-multi`, `midpoint-single`,
  `midpoint-multi`, `midpoint-cities`) and 1 into csv (`csv:editor`). On a site that doesn't ship that
  tool, `link()` is null and the link's label stays as plain text.
- **The tab's title** takes the site's name (`installedSite().name`), as `@tpg-kit/solid`'s
  `usePageTitle` asks, and so does the welcome line: "Welcome to Cellery's TPG Tools" on Cellery.
- **One screenshot.** The images are the site's (`apps/cellery/public/images/`), and only
  `layers.png` is copied. Eleven more would show real player names, or players' points (their
  locations or the names of their places), which D24 keeps out of the repo, so their cards show their
  text only:

  | Left out | Shows |
  |---|---|
  | `voronoi-head2head.png`, `leaderboard-midpointmulti.png`, `simulator-teamtpg.png` | real players' and teams' names |
  | `context-anywhere.png`, `context-midpoint.png`, `midpoint-unrealperformance.png` | a list named after a real player (`context-midpoint.png` also a player's place) |
  | `csv-editor.png`, `leaderboard-midpoint.png`, `context-voronoi.png` | a player's points and the names of their places |
  | `voronoi.png`, `midpoint.png` | players' points on the map |

  New screenshots, taken on the mock's synthetic data, can bring them back.

## Tests

- `guide.equivalence.test.tsx`: the page against its golden, `src/__fixtures__/guide-goldens.json`.
  `guide.cases.test-utils.tsx` has the cases (the contents, scrolling, following the links); the
  recording holds none of the eleven screenshots.
- `guide.links.test.tsx`: the same page on a site without proximity or csv: the same text in the same
  order, and no link.
- `guide.site-name.test.tsx`: on a site with another name, the welcome line names it.

Both install a test site (`guide.site.test-utils.ts`) whose tools have the routes and names of
proximity's and csv's manifests. `apps/cellery`'s `src/site.test.ts` checks the manifest against
recorded lists: its routes and redirects, route names, nav, flags and Storage tab rules.
