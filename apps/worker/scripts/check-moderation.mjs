#!/usr/bin/env node
// The runbook's step 9 (D75): can the Worker read production's moderation file? The owner
// downloads it to a file outside the repos, then, from apps/worker:
//
//   node scripts/check-moderation.mjs <the moderation.json you downloaded>
//
// It prints one line, "readable, N entries" (exit 0) or "unreadable" (exit 1), and nothing else: never
// an entry (they name owners), a byte of the file, or why it doesn't parse (a JSON error quotes the
// file's start). It reads the file as leaderboard/listing.ts's loadModeration does: JSON holding an
// object, not null and not a list. A file that isn't UTF-8, or starts with a byte-order mark, is
// unreadable: the Worker writes neither, and may not read them.

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * The file's bytes, read as the Worker reads them: readable, with its entry count, or not.
 * @param {Uint8Array} bytes
 * @returns {{ readable: true, entries: number } | { readable: false }}
 */
export function checkModeration(bytes) {
  let map;
  try {
    map = JSON.parse(new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes));
  } catch {
    return { readable: false };
  }
  if (typeof map !== 'object' || map === null || Array.isArray(map)) return { readable: false };
  return { readable: true, entries: Object.keys(map).length };
}

/** The verdict's one line. */
export function verdictLine(verdict) {
  return verdict.readable ? `readable, ${verdict.entries} ${verdict.entries === 1 ? 'entry' : 'entries'}` : 'unreadable';
}

/**
 * The command line: the exit code (0 readable, 1 unreadable, 2 not one path). Everything it prints
 * goes to `print`.
 * @param {string[]} argv
 * @param {{ read?: (path: string) => Uint8Array, print?: (line: string) => void }} [o]
 */
export function main(argv, { read = (p) => readFileSync(p), print = (l) => console.log(l) } = {}) {
  if (argv.length !== 1 || argv[0].startsWith('-')) {
    print('usage: node scripts/check-moderation.mjs <the moderation.json you downloaded>');
    return 2;
  }
  let verdict;
  try {
    verdict = checkModeration(read(argv[0]));
  } catch {
    // not there, or not a file: no file the Worker could read either
    verdict = { readable: false };
  }
  print(verdictLine(verdict));
  return verdict.readable ? 0 : 1;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exit(main(process.argv.slice(2)));
}
