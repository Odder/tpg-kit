// The home folder pattern (a Users, home or root folder in a path, slashes or backslashes, escaped
// or not, any case), as the privacy sweep defines it: its HOME_PATH line in
// tooling/scripts/privacy-sweep.mjs. The checks that committed build output carries no machine
// paths (D36) use it too, so there is one pattern for both. The sweep stays one file with nothing
// to import (a review runs main's copy of it on its own), so this reads the pattern from its
// source. Here any match is a home folder path: the build output may name no home folder at all,
// a placeholder or CI's included, so the sweep's allowed words don't apply.
import { readFileSync } from 'node:fs';

const SWEEP = new URL('../scripts/privacy-sweep.mjs', import.meta.url);
const line = /^const HOME_PATH = String\.raw`([^`$]*)`;\r?$/m.exec(readFileSync(SWEEP, 'utf8'));
if (!line?.[1]) throw new Error("tooling/scripts/privacy-sweep.mjs has no HOME_PATH line this can read: one String.raw literal on one line, with no '${'");

/** The privacy sweep's home folder pattern, as a regular expression's source (flags 'giu'). */
export const HOME_PATH: string = line[1];

/** A new global matcher for it: every match is a home folder path. */
export const homePathPattern = (): RegExp => new RegExp(HOME_PATH, 'giu');
