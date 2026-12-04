> **Design history.** This is `host-sync-report.md` from the codebase the site was built from before the toolkit, where
> it was never committed (copied 2026-11-14). It explains why the host database works the way it does, and it's what
> `@tpg-kit/host-db` implements. Paths and file names refer to that codebase. Edits: three local scratch paths
> generalised to `<scratchpad>`, and a testing term that is also a handle reworded ("serial reference run").

# Host context storage: current state, redesign, refactor

> **Status (2026-11-01): implemented, with every recommendation in Part 5.**
>
> - **Phase 0** (the 4.0 fixes + the kill switch): commit `89ec556`.
> - **The host database, migration, store rewrite, page changes and backup rework:** commit
>   `e3994b5`.
> - **Deploy order:** Phase 0 first, then wait until hosts have loaded it (a week is plenty).
>   Then deploy the rest.
>   - Deploying both together is still lossless: anything an old tab saves after the migration is
>     imported as a "(recovered)" copy. It's just noisier.
> - **Tests:** `src/lib/host-db/*.test.ts` (the engine) and `src/stores/host-migrate.test.ts`
>   (v1 → v2). `src/stores/host-sync.solid.test.ts` runs host-sync.md tests 1–4 against the real
>   store in several tabs, checking every field.

Companion to `host-sync.md`. Part 1 describes how saving works today and every way it breaks.
Part 2 compares the proposals and gives the result of an adversarial review. Part 3 is the
recommended design, and Part 4 the refactor to get there.

---

## Part 1: Current state

### 1.1 How a context is stored today

A context isn't one thing in storage. It is spread over about ten slots, and most of those slots
don't say which context they belong to.

| Slot | Where | Whose is it? |
|---|---|---|
| `tpg_host:ctx:<id>` | IndexedDB (`tpg-kv`) | That context, but it's a *mirror*, refreshed 300 ms after edits by `syncActiveContext` |
| `tpg_host:working` | IndexedDB | "Whatever context is active". The real live copy, written on every change |
| `tpg_host:active` | IndexedDB | One active context id **for the whole browser** |
| `tpg_host:thread`, `:teams`, `:export-format`, `:viewing` | IndexedDB | The active context's live round (no id on the record) |
| `tpg_host:round-targets` | IndexedDB | The last Generate output, **with no context at all** |
| `tpg_host_targets`, `_target_mode`, `_target_prov` | **localStorage** | The Round Target card. **No context, no round, not leader-gated, never re-read** |
| `tpg_host:players`, `:formulas`, `:export-saved`, `:fresh` | IndexedDB | Global. Whole-blob, last writer wins |
| `tpg_host:reviews` | IndexedDB | Global, keyed by *round id*. Copies of a context share round ids |
| `tpg_host_leader` | localStorage | The leader lease (heartbeat 2 s, stale after 6 s) |

In memory, each tab holds `hostConfigs` (every record), a `working` store, and separate signals for
the thread, teams, `roundTargets`, export format and viewed round, plus the `hostTargets` card store.
For the active context, the truth is split across `working`, those signals and the card store.
`syncActiveContext` stitches them back into the record by copying a hand-written list of fields.

**Multi-tab model.** One tab per browser is the "leader" and is the only one that persists. Every
other tab is a follower: on a BroadcastChannel ping it re-reads storage, which includes the
leader's *active context*, and its own edits are dropped. "Edit here" moves the lease.

**How each earlier fix fell short:**
- **10854f0 (lease + gate):** stopped concurrent writes by making the browser single-writer and
  single-workspace. The target card was never routed through the gate, and taking over doesn't
  re-sync.
- **744fc76:** if the lease can't be written, the tab becomes leader anyway. With localStorage
  full, every tab leads.
- **7cddf6d (IndexedDB, one record per context):** removed the whole-list overwrite, but kept the
  context-less workspace slots and the ungated card. It also moved the "seed the card from
  `roundTargets`" step into boot.
- **ea1c1e2 (`claimContext`):** fixes async work across a context switch within one tab. The claim
  covers the context but not the round.

**Root causes** (everything below is one of these four):
1. Per-context data stored in slots with no context id.
2. Whole-blob writes from a tab's copy, which may be stale (last writer wins).
3. A browser-wide leader and active context, instead of independent tabs.
4. A copy-then-sync pipeline that depends on a hand-maintained field list.

### 1.2 Bugs, ranked

Both audits ran two-tab simulators that import the real stores, outside the repo. "Reproduced"
means one of them shows the bug. The harnesses are kept, and can be promoted to regression tests:
- `<scratchpad>\harness\`
- `<scratchpad>\vt\`

**Critical**

- **C1. The target card leaks between contexts.** This is the reported bug. Reproduced 5 ways.
  The card is one localStorage slot that every tab writes and no tab re-reads:
  - **A follower's switch leaks into the leader on reload.** Tab A leads on X. Tab B (a follower)
    switches to Y, which writes Y's target into the slot. A reloads (F5, or Memory Saver restores
    it) and boots X with Y's target. 300 ms later X is saved with Y's target, mode and radius.
  - **A follower pulled back to the leader's context keeps the other context's card.** B is on Y.
    Any leader write pings B, and an idle leader still writes on its backup tick, 60 s after mount
    and then every 15 min. B snaps back to X but keeps Y's card, and shows X's announcements with
    Y's target. Promote B by closing A or clicking "Edit here": its next edit saves X with Y's target.
  - **Same context in two tabs: a stale card overwrites a newer target.** A fixes the target. B
    mirrors everything except the card. After a takeover, B saves the old target. If B then locks
    the round, the round is scored against the old target.
  - **History view.** The viewed-round pointer is shared but the card isn't, so a promoted follower
    writes the current round's card into a past round's snapshot.
  - **What a wrong card spreads into:** locked round outcomes, publish/republish, Discord
    announcements, YAML export, KML, cloud backup.
- **C2. `roundTargets` leaks with a single tab.** Reproduced. Generate in X, then switch to Y,
  which has an empty card. Y's "Generated" panel still shows X's draw. Reload: boot fills the empty
  card from `roundTargets` (`host.ts:2944`), and Y is saved with X's target. **Re-roll** on that
  leftover panel puts X's targets into Y's card.
- **C3. One workspace per browser.** Reproduced. A second tab can't work on a different context.
  It is a follower, its edits are dropped, and the leader's next write pulls it onto the leader's
  context. Edits typed after that jump land in the wrong context once "Edit here" is clicked.
  "Edit here" doesn't save the new active id, so the next boot opens the old context.

**High**

- **H1. Publish dialog keeps the previous context's form.** `PublishModal` is mounted once per
  Leaderboard page. Switch context from the menu and publish, and **B's snapshot goes to A's slug**.
  A's slug is then stamped onto B, so two contexts share one board.
- **H2. `syncActiveContext` skips `firstRoundNumber` and `fairDraw`.** Reproduced. Switch away and
  back, and the next round renumbers from 326 to 1. YAML export and backup carry the stale values.
- **H3. Any page of the app can hold the lease.** Reproduced. `App.tsx` imports `pages/Host`
  statically, so the host store hydrates and joins the election on every route. If `/games` was
  opened first, the `/host` tab is a follower and loses everything when it closes.

**Medium**

- **M1. Takeover and promotion don't re-sync.** Reproduced. A sets the season, B takes over within
  milliseconds and makes an edit, and the season is gone from both tabs and from storage.
- **M2. A lease write failure makes every tab leader.** Reproduced. With localStorage full you get
  split-brain, and every write is last-writer-wins.
- **M3. Actions in a follower look done, then revert.** Publish, rename and unpublish reach the
  server but lose the local `published` pointer. Restore, delete and import revert on the next
  re-read.
- **M4. "Back up now" in a follower** uploads its stale copy and marks it as the last upload.
- **M5. Context edits made while viewing another round** never reach the record. Reproduced:
  season undefined in the backup.
- **M6. Generation claims a context, not a round.** Change rounds during a slow draw and the result
  lands in the round now on screen.
- **M7. Storage full.** `storageFull` clears on any small successful write. Failed writes are
  never retried. A quota failure on the card only reaches the console.

**Low**

- **L1. Review marks bleed between copies of a context.** Records are keyed by round id, and
  duplicating or importing a context keeps the round ids. All contexts share one 1000-record cap.
- **L2. Two leaders, or none.** A background tab's throttled heartbeat lets two tabs lead. A page
  restored from bfcache resumes as leader without re-reading. Two tabs booting together can both
  lead, or both demote.
- **L3. A failed hydration still enables writes,** and saves the default "Main TPG" over storage.
- **L4. A failed IndexedDB open pins that tab to localStorage** for its lifetime. Its writes are
  invisible to the other tabs.
- **L5. Load migrations are never saved.** They re-run in every tab and mint different random ids.
- **L6. Clearing Settings → Storage → Host** collapses the context list.
- **L7. A stale tab saving a deleted context brings it back** (orphans are appended to the order).
- **L8. Drafts outlive a context switch.** Roster add/paste, generator rename and Rig results
  commit into the new context. GeoJSON file reads and clipboard pastes write after an await with
  no claim.
- **L9. Restore's safety checks use a lagging copy.** The diff compares counts only, never targets.
  The pre-restore snapshot is written but never read.

### 1.3 The host-sync.md tests, today

| Test | Result | Why |
|---|---|---|
| 1. Save a context, all fields | **Fail** | H2, C2, M5 |
| 2. Two different contexts | **Fail, by design** | C3. The second tab can't save; on top of that, C1 |
| 3. The same context twice | **Fail** | The follower saves nothing; C1 and M1 on takeover |
| 4. Offline | **Pass on its own** | Nothing on the save path uses the network, but tests 1–3 still fail offline |

`host.ts` (about 3000 lines) has no unit tests. Nothing tests card persistence, context switching
or multiple tabs.

---

## Part 2: The proposals, and what the review found

An agent reviewed all three proposals, trying to break them. It checked the claims that matter in
real Chromium (two tabs, Playwright) and against the repo's code. Its scripts are in
`<scratchpad>\review\`.

**Proposal 1 (local copy + version check on focus/save).**
- Its core is right: tabs are independent, pull eagerly, and check a version.
- It breaks on *check-then-push*. The check and the push are two steps, and another tab can write
  between them. Measured: 2 tabs × 300 edits this way **lost 300 of the 600 updates**.
- "Pull, apply our changes" needs to know what *our changes* are. A local copy only gives you a
  diff, and diffs misalign on lists without ids (targets, submission entries have none).
- Timestamps order edits, not saves. Saving only on focus misses async work (Generate, enrich,
  Fair Draw) and side-by-side windows.
- Make the check-and-push one atomic step, and record intent instead of diffing, and you have
  Proposal 3.

**Proposal 2 (simplified git).**
- Worth keeping: showing a conflict when a change can't be merged.
- But a merge UI for hosts, a base snapshot per tab (twice the memory for a 20 MB context), diffs
  over id-less lists, and losing work when a commit is discarded make it heavier than it needs to be.
- If you commit on every keystroke it turns into Proposal 3.

**Proposal 3 (one record per context; every change is an operation applied to the newest record
inside one IndexedDB transaction).**
- The central claim **holds**. IndexedDB runs read-write transactions one at a time across tabs
  (spec, transaction scheduling). Measured: 2 tabs × 300 read-modify-writes, **600 of 600 kept**,
  591 interleavings.
- **Git, but each commit is one operation and rebasing is automatic.** The review found that the
  draft got the big idea right but was naive in about a dozen places. Part 3 includes every fix.
  The ones that changed the design:
  - **Operations must be data, addressed by id. Code closures don't work.** Most current actions
    compute a whole new array in the tab and set it (`setTeams([...teams(), x])`, `setRounds(...)`,
    `writePlayers(all)`). Replayed on newer data, those silently delete another tab's change. For
    example, A adds player X while B approves a submission, and X vanishes. Index addressing
    (`terms[i]`, "the first target", "the selected generator's buffer") hits the wrong thing after
    a replay.
  - **Decisions can't be blindly replayed.** Example: B pastes a late submission, then A, a few
    milliseconds behind, locks the round. Replaying A's lock would freeze a snapshot without B's
    submission. Lock, start-next-round, delete-round, restore and identity rebuilds must check that
    what they read hasn't changed, and otherwise stop with "changed in another tab — review and
    retry".
  - **Records need an epoch as well as a revision.** Restore re-creates a context under the same
    id, so a stale tab's queued edits would land on the restored copy.
  - **The round workspace has to go.** Today the current round's inputs live on the context, and
    other rounds' inputs live in their snapshots. The current round's own snapshot is a stale
    duplicate. A queued edit to round R can land in R's stale snapshot after another tab made R
    current. Every round should own its inputs.
  - **Optimistic Solid updates and the saved result diverge.** Solid deletes a key set to
    `undefined`; a plain object keeps it, and the YAML then gains `name: null` lines, changing the
    backup hash. One shared apply function fixes it.
  - **No IndexedDB transaction spans two databases.** The migration needs a two-phase procedure.
  - **Old JavaScript after a deploy is routine.** The service worker is cache-first with
    `skipWaiting`, so the first load after every deploy runs the old code. An old-code tab must be
    stopped from writing *before* the new storage ships.
  - **A Web Lock held for a tab's whole life stalls backups** while that tab is frozen in the
    background (measured). Use a short per-tick lock instead.
- **Performance** (measured, one full read-modify-write):
  - 0.2 MB: 4 ms. 4 MB: 31 ms. 23.5 MB: 166 ms. Each other tab adds 15–72 ms to re-read.
  - Today's two `JSON.stringify(working)` effects cost 72–159 ms *per edit*, so medium contexts get
    faster.
  - Large contexts need their big repeated strings (custom GeoJSON is duplicated in every snapshot
    and generator) stored once by hash. The backup's `extractBlobs` already does this.

**Existing bugs the review found along the way.** These hit single-tab users today:
- **The context YAML omits `season`, `discordServer`, `discordThreadUrl` and `rules`**
  (`context-yaml.ts:131-175`). Edits to them never reach the cloud backup and don't change its hash,
  and a **restore wipes them**. Its "maximal" test fixture doesn't contain them, so the tests pass.
- **`duplicateContext` keeps `published`** (`host.ts:1204`). "Update board" on the copy overwrites
  the original's public board.

**Verdict.** Proposal 3, amended as below.

---

## Part 3: Recommended design

Seven rules. Everything else follows from them.

1. **One database, one record per context.** A new IndexedDB database, `tpg-host`:
   - `ctx:<id>` = `{ schema, epoch, rev, config, side }`. `config` is the `HostConfig`. `side` holds
     per-context data that isn't exported: review records. `rev` and `epoch` sit outside
     `HostConfig`, so the YAML and the backup hash don't change.
   - `global` = `{ rev, players, formulas, exportFormats, freshPlaceholderId }`.
   - `index` = `{ order, contexts: { [id]: { epoch, rev, name, accent… } } }`. It's tiny: the
     context menu and the staleness checks read it, so no tab has to load every context.
   - `meta` = migration marker, `lastBackupRunAt`.
   - No host data in localStorage. No silent fallback.
2. **A tab owns only what's on screen.**
   - The context is in the URL (`/host/round?ctx=<id>`). That survives reload, discard and
     back/forward, and opening a context in a new tab is a middle-click.
   - The viewed round, drafts and selections live in tab memory.
   - No shared active context, no `working` copy, no leader, no "Edit here".
3. **Every change is a small piece of data, addressed by id.**
   - The vocabulary is `set` / `unset` / `insert` / `remove` / `move`. The path uses id selectors
     that are resolved against the newest record, for example
     `['rounds', {id: r5}, 'targets', {id: t2}, 'input']`.
   - On top of those, about ten named **decision commands** (lock, start next round, delete round,
     restore, identity rebuild…) carry a precondition: a hash of what they read.
   - Values are deep-copied when the change is made. Ids, timestamps and random numbers are minted
     outside the change.
   - One `apply` function is used both for the tab's instant update and for the save. Setting a
     field to `undefined` means unset, everywhere.
4. **Saving = one IndexedDB read-write transaction.**
   - Read the newest records → apply the batch → `rev + 1` → write records + index.
   - One save in flight per tab; changes made meanwhile go in the next batch. Keystrokes coalesce
     by themselves.
   - A change whose target is gone (deleted context, wrong epoch, locked round, failed
     precondition) is **dropped with a visible notice** naming what was dropped. Never silently.
   - Edits never create records; create, delete and restore are explicit commands.
   - Storage full → keep the batch, show "not saved", retry. Any other error → drop that change with
     a notice so it can't jam the queue.
5. **Propagation.**
   - After a save, post `{keys, revs}` on a BroadcastChannel.
   - A visible tab re-reads what changed and replays its own unsaved changes on top: the one being
     saved plus the queued ones.
   - A hidden tab only marks itself stale and re-reads when it becomes visible.
   - Every tab also checks `index` on `focus`, `visibilitychange` and `pageshow`, which catches
     missed messages, bfcache and discarded tabs.
6. **Run-once work without an election.** On each 15-minute tick, every tab tries a short Web Lock
   with `ifAvailable`. Whichever gets it backs up the contexts whose `(epoch, rev)` moved, if
   `meta.lastBackupRunAt` is old enough. The backup reads committed records only; it never saves.
7. **Version guard.** If a record's `schema` is newer than the code in a tab, that tab is read-only
   and shows "reload".

**Data model change:** rounds own their inputs.
- The current round lives in `rounds[]` like every other round, with its targets (now with ids),
  target mode, radius, thread, times and Fair Draw.
- The context owns the settings: generators edited by id, scoring, templates, format, metadata, the
  live roster.
- Snapshots are written only at lock.
- YAML export still writes today's top-level `targets` / `threadMessages` / `teams` fields as a
  projection of the current round, so old files and backups import. Backup hashes change once.
- The exact field-ownership table is the first deliverable of the refactor (4.1).

**What disappears:** `working`, `hostConfigs`-as-truth, `syncActiveContext` and its field list,
`persistWorking`, `claimContext`, `host-tabs.ts`, the Host.tsx mirror effects, the leader banner,
the mismatch repair, `restoreSnapshotToWorkspace` / `captureViewedRound`, the `tpg_host_targets`
slot and persisted `roundTargets`.

**What each requirement rests on:**
- **Wrong context:** every change names its record and round by id. There is no shared slot.
- **Stale overwrite:** changes are applied to the newest record inside the transaction; no tab ever
  writes "its copy".
- **Two tabs, same context:** both are editable and live within milliseconds. A near-simultaneous
  edit of the *same* field resolves to the later save, and both tabs show it.
- **Offline:** IndexedDB, BroadcastChannel and Web Locks are all local.

---

## Part 4: The refactor

The review counted the surface: 140 exported functions in `host.ts`, 108 `setWorking` calls (35 in
components), 67 `hostTargets` uses, and `working.*` read in about 20 files plus republish, backup and
`analysis/roster.ts`. The bulk of the work is converting the call sites.

**4.0 Ship now, before the rebuild** (small, independent):
- **YAML:** add `season`, `discordServer`, `discordThreadUrl` and `rules`, omitted when unset so
  existing hashes stay put. Replace the "maximal" fixture with a deep `Required<HostConfig>` one, so
  a new field fails to compile until it's covered.
- **Duplicate** strips `published` and the Fair Draw `committed`/`result`.
- **`syncActiveContext`** copies `firstRoundNumber` and `fairDraw`.
- **`roundTargets`:** cleared on context switch; the boot step that seeds the card from it is removed.
- **PublishModal and the other drafts** remount per context (`<Show keyed>`).
- **Target card:** its slot records the context and round it belongs to, and is ignored on a
  mismatch. Followers rebuild it from the re-read record. Its writes go through the gate.
- **The kill switch:** old code goes read-only, with a "reload" banner, once a `tpg_host_v2` marker
  exists. **This has to be live for a while before 4.6 ships.** Otherwise old-code tabs keep
  writing, and backing up, the old storage after the migration.

**4.1 Spec and measurements.**
- The field-ownership table: context setting / round input / frozen at lock / tab-only / global.
- The deep fixture (one value per union variant).
- Record sizes measured on real exported contexts. This decides whether storing big strings once
  by hash goes into v1. Commit budget: ≤ 16 ms p95.

**4.2 The storage engine,** in `src/lib/host-db/`:
- Pure code, and a factory, `createHostDb({ idb, channel, locks })`, so tests can run several tabs
  in one process.
- Contents: records, `apply`, decision commands with preconditions, the queue with one save in
  flight, rebase, broadcast, index, epochs, the schema guard, error classes and notices.
- Tests: two- and three-tab scenarios on `fake-indexeddb` (new dev dependency); a randomized
  two-tab interleaving checked against a serial reference run; a Playwright smoke test with two real pages.

**4.3 Data model.**
- Rounds own their inputs; targets and submission entries get ids.
- Generators are edited by id; the `generation` buffer becomes a derived value.
- Review records move into `side`.
- Newly minted players get deterministic ids (a hash of kind + normalised name), so two tabs
  pasting the same thread make one "Bob", not two.
- YAML projection plus import of the old shape.

**4.4 Store rewrite.**
- `host.ts` becomes read views (memos over the db store) plus commands.
- Delete everything listed under "What disappears".
- `?ctx=` routing; the viewed round in tab memory.
- The store starts only on `/host` routes: lazy-load Host and move `uid` out of the store, which
  `discord-thread.ts` imports today.

**4.5 Pages.**
- Convert about 175 call sites to commands. Add a lint rule banning raw store writes.
- The TargetCard adapter: a Solid store reconciled **by target id** with a parse cache, so typing
  doesn't remount the row. Add stays synchronous.
- ReviewModal and FormulaModal address things by id, not index.
- `<Show keyed>` per context and per round, so drafts can't cross over.
- Async work (Generate, paste, GeoJSON, publish, Rig) captures `(ctxId, roundId)` and writes by id.
- Publish's slug write is a guarded command: a rebase can't undo a server PUT.

**4.6 Migration and rollout.**
- Ship the kill switch (4.0) first and leave it live for a while. Then:
  1. Take a lock, then check the marker in `tpg-host`.
  2. Read *every* source in one read-only transaction: the `tpg-kv` keys, the localStorage
     mirrors under the same names, and the legacy `tpg_host_*` keys.
  3. Build the records:
     - Normalise and run identity migrations **once**, and save the result.
     - If a round other than the current one was on screen, its workspace goes into **that**
       round, not the current one.
     - Targets come from each context's own record, not the shared card slot.
     - Where two copies disagree, keep the other one as "(recovered)". Never pick silently.
  4. One read-write transaction on `tpg-host` re-checks the marker and writes everything.
- Old keys are left untouched. Rollback means a forward fix; cloud backup and YAML export are the
  safety net. After migration, if `tpg-kv` was written to (an old tab slipped through), offer
  "import as a copy".

**4.7 Backup.**
- The per-tick lock (rule 6). Iterate the changed contexts.
- "Back up now" flushes first, then reads the context and global records together.
- Restore is an epoch-bumping command, with the Undo snapshot written in the **same** transaction.
  Other tabs drop their pending changes for that context, with a notice.
- On Safari, which deletes storage for a site you haven't used in 7 days, show the backup status
  prominently.

**4.8 Tests: `host-sync.md` made executable.**

| Test | How it runs |
|---|---|
| 1. Save, all fields | The deep fixture through save → reload → switch → duplicate → YAML → backup → restore → migration |
| 2. Two contexts | Two `createHostDb` tabs, both orders from host-sync.md; every field checked in both |
| 3. Same context twice | As 2, plus a replay against a serial reference run |
| 4. Offline | Playwright with `setOffline(true)`, two real pages; including opening the host tool offline (RequireAuth) |
| Extra | Delete while the other tab edits; restore while the other tab edits; both tabs paste the same thread; lock while the other tab pastes; storage full; an old-code tab next to a new one |

The audits' scratch harnesses (Part 1) are the seed for the "today" versions of these.

**What can go wrong** (the review's top three):
1. **Converting the call sites** lets a whole-value capture or an index address slip through. That
   recreates silent lost updates that only show with two tabs. Guarded by the vocabulary, the lint
   ban and the randomized two-tab test.
2. **Removing the workspace:** any reader left on `working.*`, `teams()` or `hostTargets` shows or
   edits the wrong round. Publish does this today.
3. **Migration and old-code tabs** (4.6).

---

## Part 5: Decisions for you

Recommended option first.

1. **Ship the 4.0 fixes now?** Yes. They stop the reported target bug, the YAML field loss and the
   shared board, and the kill switch has to be out early anyway.
2. **Rounds own their inputs** (one location; backup hashes change once), or keep today's split
   behind an accessor? → Rounds own them. Keeping the split leaves the round-R race in place.
3. **Which context a tab shows:** `?ctx=` in the URL, or sessionStorage? → URL.
4. **The same field edited in two tabs within milliseconds:** the later save wins, or ask the host?
   → The later save wins. Decisions (lock etc.) always ask.
5. **No IndexedDB** (rare today): run unsaved with a clear banner, or keep a localStorage fallback?
   → Banner. The fallback has neither the room nor atomic writes.
6. **The "Generated" panel** (last draw): tab-only (gone after reload; Re-roll works off the card),
   or saved on the round? → Tab-only.
7. **Rollback:** forward fix only, or mirror writes back into the old storage for a few releases?
   → Forward fix only. Mirroring doubles the write paths.
8. **Storing big strings once by hash** in v1, or only if the 4.1 measurements need it? → Only if
   measured.
