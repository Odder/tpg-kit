# @tpg-kit/tool-pinpoint

Pinpoint: where a photo was taken, from its landmarks.

Its package entry is its manifest, `src/tool.ts` ([D22](../../docs/decisions.md#d22-a-tools-package-entry-is-its-manifest-2026-11-12)):
its route, name, redirect, nav entry, status and Storage tab rule.

- `pinpoint`: `/analysis/pinpoint`, Analysis → "Pinpoint" (a beta tool, so its entry says "Beta"); `/pinpoint` redirects there. Storage tab rule `pinpoint` (order 150).

## The page

`src/Pinpoint.tsx` and its six files under `src/pinpoint/` (`MathsModal.tsx`, `maths.css`,
`PhotoInfoModal.tsx`, `PhotoPane.tsx`, `PinpointMapLayers.tsx`, `types.ts`).

- **Imports** come from the packages: the solver, EXIF, FOV and photo-format code from
  `@tpg-kit/pinpoint`; opening photos, the lens and camera profiles and the annotated export from
  `@tpg-kit/browser/photos`; the map from `@tpg-kit/map`; the maths renderer from `@tpg-kit/shell/markdown`.
- **Photos decode through the site's decoder** (D41, D60): `openPhoto`'s `decode` is the shell's
  `photoDecoder()`, so a HEIC or TIFF the browser can't show goes to the site's decode Worker. On a site
  without one, such a photo fails as a failed decode does.
- **D24, comments only.** The maths library's name, in its usual mixed case, reads as a name across
  the camelCase boundary, so the comments write it `katex`, as `ui/shell` does.

The stored keys: `tpg_pinpoint_view_depth_km` (the view depth) and
`tpg_pinpoint_tilt_tip_seen` (the straightening tip), with the camera presets and lens calibrations
`@tpg-kit/browser/photos` keeps (`tpg_pinpoint_camera_profiles`, `tpg_pinpoint_lens_profiles`). The
manifest's rule covers them all. The PNG export's footer and the maths report's last line ("Made with …")
end with the installed site's name (`installedSite().name`), "Cellery's TPG Tools" on Cellery.

## Tests

- `pinpoint.equivalence.test.tsx`: the page against its golden, `src/__fixtures__/pinpoint-goldens.json`.
  `pinpoint.cases.test-utils.tsx` has the cases: empty, a photo opened (its FOV, the FOV modes, a
  camera preset, the tilt, the depth and the tip), pins placed (photo then map, map then photo, a line,
  then a solve), a solve from a saved session (the result card, its toggles and details, the JSON
  export, copy), the maths modal and the photo info modal. The photos are synthetic JPEGs with a
  made-up camera's EXIF; the solve's landmarks are placed by geometry.
  - The map is a probe (`map-probe.test-utils.tsx`) that writes what the page hands its map into the
    DOM and gives the page's layers ui/map's recording MapLibre fake to draw on
    (`maplibre.test-utils.ts`, with a Marker's `getElement()`), so their sources, layers and markers
    are compared call by call. The map itself is goldened in ui/map.
  - The maths renderer is a probe (`markdown-probe.test-utils.ts`) that hands back the derivation's
    Markdown, so the derivation is compared as text; the renderer is goldened in ui/shell.
- `pinpoint.units.test.tsx`: the same cases for someone who picked miles, with no km or metres left on the page, in
  the maths or in what's copied; and the depth field, typed in miles and kept in km.
- `pinpoint.loading.test.tsx`: what the page shows while it waits, which the golden can't say (over
  the cases' platform every read answers within a step). The photo's metadata and the maths renderer
  are held back and let go: the photo info modal's "Reading…" line, the maths modal's "Typesetting…"
  line, and a renderer that can't load (a warning, the numbers still there). And two things the
  synthetic photos don't reach: a photo with a GPS tag sends the map there, again when it's opened
  again, and one with a heading too frames its compass guess the same way; and the FOV popover's
  sensor question goes when a photo with no camera info replaces it. Last, a saved session of eight
  landmarks seen through a lens with k₁ = 0.08: the calibration finds the correction, and once it's
  applied the same photo opened again starts with it (the lens profile keeps the value applied).
- `photo-decoder.test.tsx`: a HEIC goes through the site's decoder and shows; without one, the page
  says it couldn't decode it.
- `session-file-name.test.ts`: the JSON export's file name, the photo's name and the local date and time.
- `storage.test.ts`: the two stored keys, what the page leaves in them, and the manifest's rule.
- `pinpoint.site-name.test.tsx`: the saved session solved, then PNG, on a site with another name: the
  footer ends with that name; and the maths case's report, copied there, signs with it. The equivalence
  test's site is Cellery's by name.
- `attribution.test.tsx`: the pins case with Solid's attribution engine on (the file switches it on
  itself: [tooling/vitest](../../tooling/vitest/README.md#solids-diagnostics-in-a-test-run)), and no Solid
  diagnostic. It looks at the photo's alignment lines too: every solve works them out anew, and a line
  is kept by its landmark, so a fourth pin leaves the three lines the elements they were.

`apps/cellery`'s `src/site.test.ts` checks the manifest against recorded lists: its routes and
redirects, route names, nav, flags and Storage tab rules.
