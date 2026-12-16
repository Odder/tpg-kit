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
//      factor there. It stops at the first that fails;
//   9. it waits until npm lists them all. npm scans every new version for malware before anyone can see it: usually about
//      5 minutes, sometimes 15 or more. Only what npm lists counts as published: pnpm can report success when npm was
//      killed.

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

/** How often to ask npm for the versions it was sent, and for how long, in seconds: it scans each before listing it. */
const ASK_EVERY = 15;
const ASK_UP_TO = 30 * 60;

const waitSeconds = (seconds) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, seconds * 1000);

/** Waits until npm lists `ids`, and gives back the ones it still doesn't. No clear answer is asked again: it never throws. */
function stillMissing(ids, exec, root, wait, say) {
  const listed = (id) => {
    try {
      return onNpm(id, exec, root);
    } catch {
      return false;
    }
  };
  let missing = ids;
  for (let waited = 0; ; waited += ASK_EVERY) {
    const left = [];
    for (const id of missing) {
      if (listed(id)) say(`  ${id} is on npm`);
      else left.push(id);
    }
    missing = left;
    if (!missing.length || waited >= ASK_UP_TO) return missing;
    wait(ASK_EVERY);
  }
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
  const sent = [];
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
        if (exec('pnpm', ['publish', file, '--no-git-checks'], { cwd: root, terminal: true }).status !== 0) {
          say(
            `\n${command} stopped: ${id} failed (npm's error is above). Sent to npm: ${sent.join(', ') || 'nothing'}.\nOnce that's fixed${sent.length ? ', and npm lists the ones it was sent (it scans each first, which can take 15 minutes)' : ''}, run pnpm release:publish again: it carries on from there.`,
          );
          return 1;
        }
        sent.push(id);
      }
      say('\nSent to npm, which scans each version before listing it. Waiting for that, usually about 5 minutes…');
      const missing = stillMissing(sent, exec, root, wait, say);
      if (missing.length) {
        say(
          `\n${command} stopped waiting: after ${ASK_UP_TO / 60} minutes npm still doesn't list ${missing.join(', ')}.\nIt may still be scanning: look on npmjs.com, and for an email from npm. If it never got there, run pnpm release:publish again: it sends only what npm doesn't list.`,
        );
        return 1;
      }
      say(`\nPublished ${sent.length === 1 ? '1 package' : `${sent.length} packages`}.`);
      return 0;
    });
  } catch (error) {
    if (sent.length) throw error; // only removing the temp folder can fail by then
    return refuse(error.message.trim());
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2));
}
