# Contributing

Thanks for wanting to help! Bug reports, ideas and pull requests are all welcome.

## Getting set up

The [README](README.md#get-started) gets you from a clone to the running site in three commands.

## Before you open a pull request

- Keep it to one change. Small pull requests are much easier to review.
- Add or update tests for what you change.
- Run `pnpm ci:local` and make sure it passes. GitHub only runs the quick checks, so the tests and the build are
  checked on your machine.

## A few house rules

- **No real people in the code.** No real Discord names, ids or photos, not even in tests. Use made-up players.
- **Code only depends downwards:** `packages/` ← `ui/` ← `tools/` ← `apps/`. `pnpm depcruise` tells you if it doesn't.
- **Goldens change on purpose only.** If a recorded test fails because the behaviour changed on purpose, re-record it
  (`TPG_RECORD_GOLDENS=1 pnpm exec vitest run <folder>`) and say in the pull request why the recording moved.
- **A package's API change comes with its report.** Each package's public API is in its `api.md`. When
  `pnpm check:api` fails, you changed an API, on purpose or by accident: read its diff, run `pnpm api`, and commit
  the `api.md` with your change.
- **Changing a package: commit as usual.** Its version and changelog come from your commits when I release. Run
  `pnpm changeset` if you want a better changelog line (or a bigger bump), and commit the file it makes.
- **Most packages aren't on npm, and one goes there when someone needs it.** Need one? Open an issue. Making it public is
  dropping `"private": true` from its `package.json`: `pnpm check:packages` then says what else it needs. Releasing is
  mine, in two steps: `pnpm release --go` (versions, changelogs and tags) and `pnpm release:publish` (npm).
- **A guide that stops compiling is fixed in the same change.** `pnpm check:docs` type-checks the docs site's examples
  against the packages, and names the page and line of each error.

[CLAUDE.md](CLAUDE.md) has the full set of working rules. It's written for AI agents, but it's true for everyone.

## Questions, bugs and security

Open an issue for bugs and ideas. For anything security-related, please read [SECURITY.md](SECURITY.md) first.

By contributing, you agree that your work is shared under the [MIT licence](LICENSE), like the rest of the project.
