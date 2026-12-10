# @tpg-kit/tool-verify

The Fair Draw verifier: checks that a round was drawn as its contract committed, from drand's public randomness.

Its package entry is its manifest, `src/tool.ts` ([D22](../../docs/decisions.md#d22-a-tools-package-entry-is-its-manifest-2026-11-12)):
its route, name and status.

- `verify`: `/verify`, standalone (no nav) and unlisted, reached by a draw's `?c=` link. It stays live with the `fairDraw` flag off: published boards depend on it.

## The page

`src/Verify.tsx`: its imports come from the packages, and three things come from the site:

- **The stored draw** (`?c=<code>`) is `siteApi().fairdraw.get(code)` (`@tpg-kit/shell/api`), whose call
  lives in `@tpg-kit/client`.
- **The drand relays** are asked with the site's fetch (`siteFetch()`, `@tpg-kit/shell/api`), which
  `@tpg-kit/fairdraw` takes as an option: the global `fetch` on a Worker site, the mock backend's network,
  with its fake relays, on a mock site, so there the mock's own draw verifies offline and no request
  leaves the mock.
- **The boundaries dataset** a draw inside borders bakes into its offline file is
  `<data folder>countries-10m.geojson?v=<COUNTRIES_VERSION>`, in the site's data folder
  (`platform.dataUrl`): the shell's `boundariesUrlFor(installedSite())`, the URL its boundaries loader
  reads. A site without one can't prepare that file, and says so.

Nothing here reads the `fairDraw` flag (`verify.flag.test.ts`), so a published proof verifies whatever
it says. The page knows every generation algorithm `@tpg-kit/fairdraw` knows, v1 to v5. Pasted by
hand, another round's page is refused for a one-round draw, saying which round it needs (D62,
`@tpg-kit/widgets`' ManualBeacon).

The page follows its link's `?c=` while it stays, so a new code is another draw. What the page works
out for a draw (its run and checklist, its verdict and targets, the example, where the map flies, the
latch of its automatic run) is that draw's own, made anew for each contract the page takes, by link or
by paste: a new draw starts from nothing and runs by itself once, and a run whose draw has gone ends
where nothing reads it.

## Tests

`verify.equivalence.test.tsx` plays every case of `verify.cases.test-utils.tsx` on the page and compares
it with its golden (`src/__fixtures__/verify-goldens.json`). The proofs are synthetic: one draw that verifies, one edited after
its fingerprint was shared, one draw under each generation algorithm id (v1 to v5, and one nobody
knows), three rounds mixed, drand unreachable or offline (the randomness by hand, and back to
automatic, which offers the button and doesn't run the draw again), a draw still to come
(the countdown, the example draw), and the offline verifier's download. The relays answer with made-up
signatures (nothing checks a BLS signature), and the map is a probe
(`map-probe.test-utils.tsx`) that writes what the page hands it into the DOM: the map itself is
goldened in `ui/map`. Two cases are also pinned on their own. The v5 draw verifies, with the targets
`@tpg-kit/fairdraw` draws. And one step of "drand unreachable" (D62), "paste the wrong round": the page
refuses another round's page with the round the draw needs, Verify off, and the right round then verifies.
The test's site fetch is a Worker site's (the global one, the case's world), and one more test checks the
relays are asked through it, every one and nothing else; two more check the offline file's dataset is
the shell's URL, wherever the shell puts it.

`verify.site.test.tsx` runs the page on an installed mock site: the mock backend's seeded draw
(`?c=MockDraw1`) verifies on the mock's fake relays, through `siteFetch()`, while the global fetch
fails every request and records it, and records none.

`paste.test.tsx`: a text with a contract's first fields that isn't one, pasted or stored under a
code, is refused in the page's own words ("Invalid contract JSON: …", "Couldn't load the draw: …"),
and the page goes on working. The page works a contract out before it takes it
(`@tpg-kit/fairdraw`'s `workOutContract`): found later, while the page renders, the same error would
end in the shell's error notice. The test mounts the page under a boundary standing in for the
shell's, and nothing reaches it.

`link.test.tsx`: a draw verified, then another by link, then back: each shows its own fingerprint,
note, rows and map markers, from a run of its own, and nothing of the old draw shows while the new
one loads. Followed while the first run waits for drand, the new draw runs, and the first run, ending
after it (or failing late), changes nothing on the page. A paste the page takes while the link's draw
is on its way is the newer question: what the link's read answers after it (a draw, none, a failure)
doesn't land. A paste it refuses asks nothing, and the link's draw lands when it comes.

`clock.test.tsx`: the page's one-second clock, on vitest's clock. The countdown ticks while the page is
up, and the clock stops with the page.

`attribution.test.tsx` plays the equivalence cases with Solid's attribution engine on (it switches it
on itself: [tooling/vitest](../../tooling/vitest/README.md#solids-diagnostics-in-a-test-run)), and no
case may draw a Solid diagnostic. Two things it keeps: the automatic run's effect doesn't follow what
the run writes (`verifying`, the targets), and the checklist's rows stay as their steps change, which
one more test checks on the rows themselves.

## Known limits

- **On a mock site only the mock's own draw fetches its randomness.** The mock's fake relays serve
  only the round its seeded draw (`MockDraw1`) is drawn at, and any other round is a 404 there; the real
  relays are never asked. So a real draw opened on a mock site can't fetch its randomness and
  drops to the manual "paste the round" entry.
- **The offline verifier's file** (`/verify.html`, the "Offline verifier ↓" button) is `apps/verify`'s
  which Cellery serves on its dev server and puts beside its build. A site that serves none
  there gets whatever the server answers (a dev server's index page), or "HTTP 404".
