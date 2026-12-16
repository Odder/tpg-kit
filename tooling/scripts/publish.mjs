#!/usr/bin/env node
// Puts the public packages on npm (D85), after `pnpm release --go` has set their versions and tags:
//   pnpm release:publish             publishes every public package whose version isn't on npm yet, the ones others
//                                    depend on first. What's on npm can't be taken back.
//   pnpm release:publish --dry-run   everything but that: it stops at the list of what would go out.
//
// In order:
//   1. it refuses off main, or with any change (untracked files too);
//   2. it refuses when a public package's version has no release tag;
//   3. it asks npm which versions it has, and leaves those alone. So after a failure, running it again carries on;
//   4. it refuses when a package it would publish has changed since its tag: npm would get something else than the tag
//      names;
//   5. it refuses when you aren't logged in to npm. GitHub's release workflow (.github/workflows/release.yml) has no
//      login: npm trusts the workflow itself (its `id-token` permission), when each package is published. A dry run
//      only says so;
//   6. it builds and packs the public packages, and tries them in an empty project (check-publish.mjs);
//   7. it prints what goes out, with each tarball's size and number of files;
//   8. it publishes those same tarballs, one by one, with `pnpm publish`, on your terminal: npm asks for your second
//      factor there. After each it asks npm for that version, since pnpm can report success when npm was killed. It stops
//      at the first that fails, or that npm doesn't have about a minute later.

import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { publicPackages } from './build-packages.mjs';
import { checkPublish, listTarballs, withTempFolder } from './check-publish.mjs';
import { changesSince, defaultExec, gitIn, lastRelease, treeProblem } from './release.mjs';

/** Whether npm has `id` (`@tpg-kit/geo@0.1.0`). Throws when npm gives no clear answer. */
function onNpm(id, exec, root) {
  const r = exec('pnpm', ['view', id, 'version', '--json'], { cwd: root });
  if (r.status === 0 && r.stdout.trim()) return true;
  if (/"code":\s*"E404"/.test(r.stdout)) return false;
  throw new Error(`npm didn't say whether it has ${id}:\n${`${r.stdout}\n${r.stderr}`.trim()}`);
}

/** The seconds before each time npm is asked for a version just published: it can take a moment to list one. */
const ASK_AFTER = [0, 2, 4, 8, 16, 30];

const waitSeconds = (seconds) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, seconds * 1000);

/** Whether npm has `id`, just published. No clear answer is asked again too: this never throws. */
function arrived(id, exec, root, wait, say) {
  return ASK_AFTER.some((seconds, i) => {
    if (i === 1) say("npm doesn't list it yet. Asking again, for up to a minute…");
    wait(seconds);
    try {
      return onNpm(id, exec, root);
    } catch {
      return false;
    }
  });
}

/**
 * `pnpm release:publish [--dry-run]`: the exit code. deps (for the tests): cwd, env, exec (runs git and pnpm, which
 * hands npm's commands to npm), check (checkPublish), wait (for a number of seconds), out.
 * @param {string[]} argv
 */
export function main(argv, deps = {}) {
  const say = deps.out ?? console.log;
  const env = deps.env ?? process.env;
  const exec = deps.exec ?? defaultExec(env);
  const check = deps.check ?? checkPublish;
  const wait = deps.wait ?? waitSeconds;
  const args = argv[0] === '--' ? argv.slice(1) : argv;
  const dryRun = args[0] === '--dry-run';
  const command = `pnpm release:publish${dryRun ? ' --dry-run' : ''}`;
  if (args.length > (dryRun ? 1 : 0)) {
    say('pnpm release:publish: --dry-run is its one option.');
    return 1;
  }
  const refuse = (why) => {
    say(`${command} refused: ${why}\nNothing was published.`);
    return 1;
  };
  const done = [];
  try {
    const top = exec('git', ['-C', deps.cwd ?? process.cwd(), 'rev-parse', '--show-toplevel']);
    if (top.status !== 0) return refuse("this isn't a git checkout.");
    const root = resolve(top.stdout.trim());
    const git = gitIn(root, exec);
    const problem = treeProblem(git);
    if (problem) return refuse(`${problem}.`);

    const packages = publicPackages(root).map((p) => ({ ...p, id: `${p.json.name}@${p.json.version}` }));
    const untagged = packages.filter(({ json }) => lastRelease(git, json.name)?.version !== json.version);
    if (untagged.length) {
      return refuse(
        `no release tag for ${untagged.map((p) => p.id).join(', ')}. Run pnpm release --go first (or, if it's released and this clone has no tags: git fetch --tags).`,
      );
    }
    const todo = packages.filter((p) => !onNpm(p.id, exec, root));
    if (!todo.length) {
      say(`${command}: nothing to publish. npm has the version of every public package.`);
      return 0;
    }
    const changed = todo.filter((p) => changesSince(git, p.id, `packages/${p.folder}`, p.json));
    if (changed.length) return refuse(`changed since the release tag: ${changed.map((p) => p.id).join(', ')}. Release the changes first: pnpm release --go`);
    const loggedIn = Boolean(env.ACTIONS_ID_TOKEN_REQUEST_URL) || exec('pnpm', ['whoami'], { cwd: root }).status === 0;
    if (!loggedIn && !dryRun) return refuse("you aren't logged in to npm. Run npm login first.");

    say('Building, packing and trying the packages in an empty project (about 15 s)…');
    return withTempFolder((dir) => {
      const tarballs = check(packages, dir);
      const going = todo.map((p) => tarballs.find((t) => t.name === p.json.name));
      say(`${dryRun ? 'Would publish' : 'Publishing'}, in this order:\n${listTarballs(going)}`);
      if (dryRun) {
        say(`\nA dry run: nothing was published.${loggedIn ? '' : ' To publish, run npm login first.'}`);
        return 0;
      }
      for (const { name, version, file } of going) {
        const id = `${name}@${version}`;
        say(`\n${id}`);
        const stop = (why, next) => {
          say(
            `\n${command} stopped: ${id} ${why}. Published: ${done.join(', ') || 'nothing'}.\n${next}, run pnpm release:publish again: it carries on from there.`,
          );
          return 1;
        };
        if (exec('pnpm', ['publish', file, '--no-git-checks'], { cwd: root, terminal: true }).status !== 0) {
          return stop("failed (npm's error is above)", "Once that's fixed");
        }
        if (!arrived(id, exec, root, wait, say)) {
          return stop("isn't on npm, though pnpm reported no error", 'npm may only be slow to list it. In a few minutes');
        }
        done.push(id);
      }
      say(`\nPublished ${done.length === 1 ? '1 package' : `${done.length} packages`}.`);
      return 0;
    });
  } catch (error) {
    if (done.length) throw error; // only removing the temp folder can fail by then
    return refuse(error.message.trim());
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2));
}
