// The changelog lines `changeset version` writes (config.json's "changelog"). Changesets' own (@changesets/cli/changelog),
// but for the dependencies: it writes "- Updated dependencies" once per changeset that moved one, and the changesets
// `pnpm release` generates aren't committed yet, so each of those lines would say the same. This writes it once.

/** A changeset's line: its summary's first line, the rest indented under it, after its commit when it has one. */
async function getReleaseLine(changeset) {
  const [first, ...rest] = changeset.summary.split('\n').map((l) => l.trimEnd());
  return [`- ${changeset.commit ? `${changeset.commit.slice(0, 7)}: ` : ''}${first}`, ...rest.map((l) => (l ? `  ${l}` : ''))].join('\n');
}

/** The dependencies this release moves to, once. */
async function getDependencyReleaseLine(_changesets, dependenciesUpdated) {
  if (!dependenciesUpdated.length) return '';
  return ['- Updated dependencies', ...dependenciesUpdated.map((d) => `  - ${d.name}@${d.newVersion}`)].join('\n');
}

export default { getReleaseLine, getDependencyReleaseLine };
