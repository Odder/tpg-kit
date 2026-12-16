# Changesets

You don't need one. Change a public package (one without `"private": true`) and commit as usual: when I release (`pnpm release`), it gets a
patch, with your commits' subjects as its changelog, or a minor or a major if its API changed that much (D81).

Want a better changelog line, or a bigger bump? Run `pnpm changeset`, pick the packages and the bump, write the line,
and commit the file it makes here.
