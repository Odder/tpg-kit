// File-system helpers for the guard in private-tools.ts: paths with their links resolved, file
// identities (hard links), the small private files the base64 check looks for (and tracked public
// files with the same bytes), and what publicDir holds.

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import path from 'node:path';

export const slash = (p: string) => p.replaceAll('\\', '/');
/** A module id as a plain path: no `\0` prefix, no query. */
export const cleanId = (id: string) => slash(id.replace(/^\0/, '').replace(/\?.*$/, ''));
/** Paths compare case-insensitively on Windows, where `c:/` and `C:/` are the same drive. */
export const comparable = (p: string) => (process.platform === 'win32' ? p.toLowerCase() : p);
/** Is `p` the directory `dir` itself, or under it? */
export const isWithin = (p: string, dir: string) => {
  const a = comparable(slash(p));
  const b = comparable(slash(dir));
  return a === b || a.startsWith(`${b}/`);
};

/**
 * The path with every link on it resolved: symlinks, and on Windows directory junctions too. For
 * a path that doesn't exist (yet), the real path of its nearest existing parent with the rest
 * appended, so `<junction>/missing.png` still resolves through the junction. Only absolute paths;
 * anything else comes back as it is.
 */
export function realPath(p: string, cache?: Map<string, string>): string {
  if (!path.isAbsolute(p)) return p;
  const hit = cache?.get(p);
  if (hit !== undefined) return hit;
  let head = path.resolve(p);
  const rest: string[] = [];
  while (!existsSync(head)) {
    const parent = path.dirname(head);
    if (parent === head) break;
    rest.unshift(path.basename(head));
    head = parent;
  }
  let real = head;
  try {
    real = realpathSync.native(head);
  } catch {
    // unreadable: keep the path as it is
  }
  const out = slash(rest.length ? path.join(real, ...rest) : real);
  cache?.set(p, out);
  return out;
}

export interface SmallFile {
  file: string;
  bytes: Buffer;
  base64: string;
}

/** Every file of `min` to `max` bytes under `dir`, skipping node_modules/ and .git/ and links. */
export function smallFiles(dir: string, min: number, max: number): SmallFile[] {
  const out: SmallFile[] = [];
  const walk = (d: string) => {
    for (const entry of readdirSync(d, { withFileTypes: true })) {
      if (entry.name === 'node_modules' || entry.name === '.git') continue;
      const full = `${d}/${entry.name}`;
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile()) {
        const { size } = statSync(full);
        if (size >= min && size <= max) {
          const bytes = readFileSync(full);
          out.push({ file: full, bytes, base64: bytes.toString('base64') });
        }
      }
    }
  };
  if (existsSync(dir)) walk(slash(dir));
  return out;
}

/**
 * A file's identity, the same for every hard link to it (its device and inode, or on Windows its
 * volume and file index). Undefined for anything that isn't a file.
 */
export function fileIdentity(p: string): string | undefined {
  try {
    const st = statSync(p, { bigint: true });
    return st.isFile() && st.ino !== 0n ? `${st.dev}:${st.ino}` : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The identity of every file under these directories, mapped to its path. node_modules/ and .git/
 * are left out: pnpm hard-links every installed file to its store, which the public tree shares.
 */
export function fileIdentities(dirs: string[]): Map<string, string> {
  const out = new Map<string, string>();
  const walk = (d: string) => {
    for (const entry of readdirSync(d, { withFileTypes: true })) {
      if (entry.name === 'node_modules' || entry.name === '.git') continue;
      const full = `${d}/${entry.name}`;
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile()) {
        const id = fileIdentity(full);
        if (id && !out.has(id)) out.set(id, full);
      }
    }
  };
  for (const d of dirs) if (existsSync(d)) walk(slash(d));
  return out;
}

/** Git's id for a blob with these bytes (SHA-1, git's default object format). */
const blobId = (bytes: Buffer) => createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex');

/**
 * For each of these files, a file with exactly the same bytes that git tracks in the repo (its
 * index), outside `privateDirs` and node_modules/. Untracked and ignored files don't count, and
 * neither do symlinks; outside a git work tree nothing does.
 */
export function publicCopies(root: string, privateDirs: string[], files: SmallFile[]): Map<SmallFile, string> {
  const found = new Map<SmallFile, string>();
  let listing: string;
  try {
    listing = execFileSync('git', ['--no-optional-locks', '-C', root, 'ls-files', '--stage', '-z'], {
      encoding: 'utf8',
      maxBuffer: 1 << 28,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
  } catch {
    return found;
  }
  const tracked = new Map<string, string>(); // blob id -> path
  for (const entry of listing.split('\0')) {
    const m = entry.match(/^(100644|100755) ([0-9a-f]{40,64}) \d\t(.+)$/);
    if (!m) continue;
    const [, , oid = '', file = ''] = m;
    const full = `${slash(root)}/${file}`;
    if (file.split('/').includes('node_modules') || privateDirs.some((d) => isWithin(full, d))) continue;
    if (!tracked.has(oid)) tracked.set(oid, full);
  }
  for (const f of files) {
    const copy = tracked.get(blobId(f.bytes));
    if (copy) found.set(f, copy);
  }
  return found;
}

/** A Windows shortcut: it holds an absolute local path (and so the user's folder). */
const SHORTCUT = /\.(?:lnk|url)$/i;
/** A Windows folder's settings (Explorer writes one when a folder is customised): it can hold an absolute local path too. */
const FOLDER_SETTINGS = /^desktop\.ini$/i;

/**
 * What publicDir (copied into a build as it is) must not hold: anything that `isPrivate` says
 * leads into private/ (links, hard links; the directory itself included, and a directory that leads
 * there is reported, not entered), Windows shortcuts (.lnk, .url) and Windows folder settings
 * (desktop.ini, any case). Follows links into directories, once each.
 */
export function publicDirProblems(dir: string, isPrivate: (p: string) => boolean): { private: string[]; shortcuts: string[]; folderSettings: string[] } {
  const found = { private: [] as string[], shortcuts: [] as string[], folderSettings: [] as string[] };
  const seen = new Set<string>();
  const walk = (d: string) => {
    if (isPrivate(d)) {
      found.private.push(d);
      return;
    }
    const real = comparable(realPath(d));
    if (seen.has(real)) return;
    seen.add(real);
    for (const name of readdirSync(d)) {
      const full = `${d}/${name}`;
      if (isPrivate(full)) found.private.push(full);
      else if (statSync(full, { throwIfNoEntry: false })?.isDirectory()) walk(full);
      else if (SHORTCUT.test(name)) found.shortcuts.push(full);
      else if (FOLDER_SETTINGS.test(name)) found.folderSettings.push(full);
    }
  };
  if (existsSync(dir)) walk(slash(dir));
  return found;
}
