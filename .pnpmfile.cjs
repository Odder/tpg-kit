// pnpm's install hooks: it reads this file from the workspace's root, and runs readPackage on every package's
// package.json before resolving it.
//
// TypeDoc (apps/docs's API reference) runs on TypeScript's JavaScript API, which TypeScript 7.0 doesn't have. It asks
// for `typescript` as a peer, and pnpm gives a peer the `typescript` of the package above it (apps/docs's, or else the
// workspace root's): 7.0. A dependency of the same name doesn't help (the peer wins), and packageExtensions can only
// add, so this takes the peer away and gives TypeDoc a dependency on TypeScript 6 instead, the same version as the
// catalog's typescript-api and dependency-cruiser's (pnpm-workspace.yaml says why that one needs it).

module.exports = {
  hooks: {
    readPackage(pkg) {
      if (pkg.name === 'typedoc' && pkg.peerDependencies?.typescript) {
        delete pkg.peerDependencies.typescript;
        pkg.dependencies = { ...pkg.dependencies, typescript: '6.0.3' };
      }
      return pkg;
    },
  },
};
