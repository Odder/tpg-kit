> **Design history.** This is `host-sync.md` from the codebase the site was built from before the toolkit, where it
> was never committed (copied 2026-11-14). It explains why the host database works the way it does, and it's what
> `@tpg-kit/host-db` implements. Paths and file names refer to that codebase. Copied unchanged.

## Terminology

**TPGContext**: A TPG setup, named "context" in the UI

## Current Behaviour

When you have multiple tabs open with the hosts tool, if you switch between them, they will occasionally "overwrite/update" certain things about eachother. A common complaint is the target will get overwritten in the wrong tab.

## Expected Behaviour

When you have multiple tabs open with the hosts tool, the data should be updated only in the TPGContext you are updating in that tab.
If you have multiple tabs with the same TPGContext open, it should stay up to date so you don't accidentally overwrite with an earlier version.

## Tests

1. Can save a TPGContext (TEST ALL FIELDS, IN ALL TESTS)
2. Can save a TPGContext correctly when 2 different TPGContexts are open simultaneously
    1. Open one, do changes, open another, do changes, check both context to see if states are correct.
    2. Open one, open another, do changes, switch back, do changes, check both
3. Can save a TPGContext correctly when 2 of the same TPGContexts are open simultaneously
    1. Open one, do changes, open another, do changes, check both context to see if states are correct.
    2. Open one, open another, do changes, switch back, do changes, check both
4. Works correct when no internet connection is had.

## Concerns

* Writing to wrong TPGContext
* Overwriting new TPGContext with stale/old data

Either are detrimental for our users who spends hours on setting things up correctly.

## Thoughts

We should rethink the current "saving TPGContexts" implementation. you are allowed to take it all out and replace it.

Remember tabs can have local states, so the user saves what they see, and not whatever the global state sees.

Remember with local states, if we have multiple tabs of the same open, we can accidentally store stale data

### Proposal

all TPGContexts are stored in a global state so all tabs can access them for read/write

Each tab contains a local state of the TPGContext they are editing, included a "last edited" hash + timestamp.

When a user interacts with a tab (puts it in focus, or tries to save), we first check "Is the last edit action in our tab equal to the one in global state? if yes, push, if not, pull, apply our changes, push"

What I am thinking is that when the tab sees the global state for your TPGContext has updated, it updates the local state immediately as well so we reduce the chance of conflicts.

### Proposal 2

all TPGContexts are stored in a global state so all tabs can access them for read/write

Each tab contains a local state of the TPGContext they are editing.

The "merging and states" etc. is based of a simplified git, so you have diffs, pull, merge, commit based  concepts. However we simplify it to not re-invent the entirety of git
