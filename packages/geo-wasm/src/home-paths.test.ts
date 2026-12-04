// D36: committed build output carries no machine paths. Rust's panic locations used to embed the
// builder's home directory; build.sh now remaps them. This reads
// every file under src/wasm/ as bytes and fails on an absolute home path.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { homePathPattern } from '../../../tooling/vitest/home-paths.test-utils';

// The privacy sweep's pattern (one for both): a Users, home or root folder between separators, on
// any drive, in any case. A separator is a run of slashes and backslashes, so a slash JSON- or
// JS-escaped (\/) counts, and so does a backslash doubled or more (a JSON or JS string writes a
// Windows path's backslashes doubled). Here every match counts, whatever follows it.

function filesUnder(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? filesUnder(join(dir, entry.name)) : [join(dir, entry.name)]));
}

/**
 * Where a file holds a home path, read three ways: as Latin-1 (one character per byte, so UTF-8
 * and ASCII text among binary bytes), and as UTF-16LE from an even and from an odd byte offset.
 * It names the reading and the offset, never the path: a failure must not print a user name.
 */
function homePaths(bytes: Uint8Array): string[] {
  const buffer = Buffer.from(bytes);
  const readings: [string, string][] = [
    ['latin1', buffer.toString('latin1')],
    ['utf16le', buffer.toString('utf16le')],
    ['utf16le from byte 1', buffer.subarray(1).toString('utf16le')],
  ];
  const found: string[] = [];
  for (const [reading, text] of readings) {
    for (const m of text.matchAll(homePathPattern())) found.push(`${reading} at ${m.index}`);
  }
  return found;
}

describe('the committed build output', () => {
  const dir = fileURLToPath(new URL('./wasm/', import.meta.url));
  const files = filesUnder(dir);

  it('is all there', () => {
    const names = files.map((f) => f.slice(dir.length).replaceAll('\\', '/')).sort();
    expect(names).toEqual([
      'geo_wasm.d.ts',
      'geo_wasm.js',
      'geo_wasm_bg.wasm',
      'geo_wasm_bg.wasm.d.ts',
      'package.json',
      'snippets/wasm-bindgen-rayon-38edf6e439f6d70d/src/workerHelpers.js',
    ]);
  });

  for (const file of files) {
    it(`${file.slice(dir.length).replaceAll('\\', '/')} holds no absolute home path`, () => {
      expect(homePaths(readFileSync(file))).toEqual([]);
    });
  }
});

describe('the check itself', () => {
  // Built at run time, so this file holds no home folder path itself (the sweep reads it too).
  // The synthetic account user-a, and CI's runner: here even the sweep's allowed words count.
  const path = (...parts: string[]) => parts.join('/');
  const win = (drive: string, ...parts: string[]) => `${drive}:${['', ...parts].join('\\')}`;
  const paths = [
    path('', 'home', 'user-a', '.cargo'),
    path('', 'home', 'runner', '.cargo'),
    path('', 'Users', 'user-a', 'x'),
    path('', 'root', '.rustup'),
    win('C', 'Users', 'user-a'),
    `c:${path('', 'users', 'user-a')}`,
    `D:${path('', 'Users', 'x')}`,
    path('', 'c', 'Users', 'user-a'), // Git Bash
    path('', 'mnt', 'c', 'Users', 'user-a'), // WSL
    win('C', 'Users', 'user-a').slice(2), // no drive
  ];
  // Each path as written, as a JSON or JS string literal writes it (backslashes doubled), and
  // with its slashes escaped (\/).
  const forms = (p: string) => [p, JSON.stringify(p).slice(1, -1), p.replaceAll('/', '\\/')];

  it('catches each kind of home path, plain or escaped, in UTF-8 and in UTF-16LE at even and odd offsets, among binary bytes', () => {
    for (const p of paths) {
      for (const form of forms(p)) {
        const utf8 = Buffer.concat([Buffer.from([0, 1, 2]), Buffer.from(form, 'utf8'), Buffer.from([0])]);
        const utf16Even = Buffer.concat([Buffer.from([0, 1]), Buffer.from(form, 'utf16le'), Buffer.from([0])]);
        const utf16Odd = Buffer.concat([Buffer.from([7]), Buffer.from(form, 'utf16le'), Buffer.from([0])]);
        expect(homePaths(utf8), form).not.toEqual([]);
        expect(homePaths(utf16Even), form).not.toEqual([]);
        expect(homePaths(utf16Odd), form).not.toEqual([]);
      }
    }
  });

  it('really tests the doubled-backslash form', () => {
    expect(forms(win('C', 'Users', 'user-a'))[1]).toBe(['C:', 'Users', 'user-a'].join('\\\\'));
  });

  it('leaves the remapped prefixes alone', () => {
    expect(homePaths(Buffer.from('/cargo/registry/src/x.rs /rustc/abc/library/std/src/y.rs src/lib.rs'))).toEqual([]);
  });
});
