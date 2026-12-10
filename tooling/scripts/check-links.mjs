#!/usr/bin/env node
// Checks every relative link and #anchor in every tracked Markdown file (`git ls-files`, so
// README.md, CLAUDE.md and the package READMEs as well as docs/), plus private/**/*.md when the
// private checkout is there (it's gitignored, so git doesn't list it). Exits 1 if any link points
// at nothing.
//
// - A path must exist with exactly that case (GitHub is case-sensitive even where Windows isn't).
// - An #anchor into a Markdown file must match one of its headings, slugged the way GitHub does
//   it (github-slugger): the heading's text, lower-cased, with punctuation removed except "-" and
//   "_", and each space turned into "-". A repeated heading gets "-1", "-2" … appended.
//   <a id="…"> / <a name="…"> anchors count too.
// - External links (any scheme, or //host) aren't fetched. Links in code blocks and code spans
//   are ignored.
// - The docs site's pages (apps/docs/src/content/docs/) link by the site's addresses, not by files: the page
//   guides/load-datasets.md is /guides/load-datasets/, so its ../calculate-midpoints/ is the page
//   guides/calculate-midpoints.md (or .mdx, or …/index.md). Links into /reference/ go to pages TypeDoc writes at build
//   time, which aren't there to check: they're skipped.

import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const isMarkdown = (name) => name.toLowerCase().endsWith('.md');

function walk(dir) {
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== 'node_modules' && entry.name !== '.git') out.push(...walk(full));
    } else if (isMarkdown(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

const rel = (p) => relative(repoRoot, p).split(sep).join('/');

// The docs site's content: a page's address is its path in here, without the extension (index is its folder's).
const siteContent = join(repoRoot, 'apps', 'docs', 'src', 'content', 'docs');
const isSitePage = (file) => !relative(siteContent, file).startsWith('..');

// The file a site link points at, from the page `file`: the target's page, or null for the generated reference.
function sitePage(file, link) {
  const page = rel(file)
    .slice(rel(siteContent).length)
    .replace(/\.mdx?$/, '/')
    .replace(/\/index\/$/, '/');
  const path = decodeURIComponent(new URL(link, `https://site${page}`).pathname);
  if (path === '/reference/' || path.startsWith('/reference/')) return null;
  const base = join(siteContent, path);
  const candidates = [`${base.replace(/[\\/]$/, '')}.md`, `${base.replace(/[\\/]$/, '')}.mdx`, join(base, 'index.md'), join(base, 'index.mdx')];
  return candidates.find((c) => existsExact(c)) ?? candidates[0];
}

// Does `abs` exist, with every path segment in exactly this case?
function existsExact(abs) {
  if (!existsSync(abs)) return false;
  const r = relative(repoRoot, abs);
  if (r.startsWith('..')) return true; // outside the repo: can't do better than existsSync
  let dir = repoRoot;
  for (const seg of r.split(sep).filter(Boolean)) {
    if (!readdirSync(dir).includes(seg)) return false;
    dir = join(dir, seg);
  }
  return true;
}

// Splits a line into code spans and the rest, so links inside `code` are skipped.
function stripCodeSpans(line) {
  return line.replace(/(`+)([\s\S]*?[^`])\1(?!`)/g, (m) => ' '.repeat(m.length));
}

// The plain text GitHub slugs for a heading: the rendered text, without markup.
function headingText(raw) {
  const parts = raw.split(/(`+[\s\S]*?`+)/);
  return parts
    .map((part, i) => {
      if (i % 2 === 1) return part.replace(/^`+\s?|\s?`+$/g, '');
      return part
        .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
        .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
        .replace(/\[([^\]]*)\]\[[^\]]*\]/g, '$1')
        .replace(/<[^>]+>/g, '')
        .replace(/\\(.)/g, '$1')
        .replace(/(^|[^\p{L}\p{N}])_+(?=\S)/gu, '$1')
        .replace(/(?<=\S)_+(?=$|[^\p{L}\p{N}])/gu, '');
    })
    .join('');
}

function slug(text) {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\p{Pc} -]/gu, '')
    .replace(/ /g, '-');
}

const anchorCache = new Map();
function anchorsOf(file) {
  if (anchorCache.has(file)) return anchorCache.get(file);
  const anchors = new Set();
  const seen = new Map();
  const add = (text) => {
    const base = slug(headingText(text.trim()));
    let s = base;
    while (seen.has(s)) {
      seen.set(base, seen.get(base) + 1);
      s = `${base}-${seen.get(base)}`;
    }
    seen.set(s, 0);
    anchors.add(s);
  };
  const lines = readFileSync(file, 'utf8').split(/\r?\n/);
  let fence = null;
  lines.forEach((line, i) => {
    const f = line.match(/^ {0,3}(`{3,}|~{3,})/);
    if (fence) {
      if (f && f[1][0] === fence[0] && f[1].length >= fence.length && !line.slice(f[0].length).trim()) fence = null;
      return;
    }
    if (f) {
      fence = f[1];
      return;
    }
    for (const m of line.matchAll(/<a\s[^>]*\b(?:id|name)\s*=\s*["']([^"']+)["']/gi)) anchors.add(m[1]);
    const atx = line.match(/^ {0,3}#{1,6}(?:[ \t]+(.*?))?(?:[ \t]+#+)?[ \t]*$/);
    if (atx) {
      add(atx[1] ?? '');
      return;
    }
    const prev = lines[i - 1];
    if (
      i > 0 &&
      /^ {0,3}(=+|-+)[ \t]*$/.test(line) &&
      prev.trim() &&
      !/^ {0,3}(#|>|\||`{3,}|~{3,})/.test(prev) &&
      !(line.trim()[0] === '-' && /^\s*([-*+]|\d+[.)])\s/.test(prev))
    ) {
      add(prev);
    }
  });
  anchorCache.set(file, anchors);
  return anchors;
}

const problems = [];
let checked = 0;
// Tracked files that were deleted but not staged yet are skipped: there's nothing to read.
const tracked = execFileSync('git', ['-C', repoRoot, 'ls-files', '-z'], { encoding: 'utf8', maxBuffer: 1 << 26 })
  .split('\0')
  .filter((p) => p && isMarkdown(p))
  .map((p) => join(repoRoot, p))
  .filter((p) => existsSync(p));
const privateDir = join(repoRoot, 'private');
const privateFiles = existsSync(privateDir) ? walk(privateDir) : [];
const files = [...new Set([...tracked, ...privateFiles])].sort();

for (const file of files) {
  const lines = readFileSync(file, 'utf8').split(/\r?\n/);
  let fence = null;
  lines.forEach((rawLine, i) => {
    const f = rawLine.match(/^ {0,3}(`{3,}|~{3,})/);
    if (fence) {
      if (f && f[1][0] === fence[0] && f[1].length >= fence.length && !rawLine.slice(f[0].length).trim()) fence = null;
      return;
    }
    if (f) {
      fence = f[1];
      return;
    }
    const line = stripCodeSpans(rawLine);
    const targets = [];
    for (const m of line.matchAll(/\]\(\s*(<[^>]*>|[^\s)]+)(?:\s+(?:"[^"]*"|'[^']*'))?\s*\)/g)) targets.push(m[1]);
    const def = line.match(/^ {0,3}\[[^\]]+\]:\s*(<[^>]*>|\S+)/);
    if (def) targets.push(def[1]);

    for (let target of targets) {
      target = target.replace(/^<|>$/g, '');
      if (/^[a-z][a-z0-9+.-]*:/i.test(target) || target.startsWith('//')) continue; // external
      checked++;
      const hashAt = target.indexOf('#');
      const pathPart = (hashAt === -1 ? target : target.slice(0, hashAt)).replace(/\?.*$/, '');
      const anchor = hashAt === -1 ? null : decodeURIComponent(target.slice(hashAt + 1));
      const where = `${rel(file)}:${i + 1}`;
      let dest = file;
      if (pathPart && isSitePage(file)) {
        dest = sitePage(file, pathPart);
        if (dest === null) continue;
        if (!existsExact(dest)) {
          problems.push(`${where}  ${target}  →  no page ${rel(dest).replace(/\.md$/, '.md(x)')}`);
          continue;
        }
      } else if (pathPart) {
        const decoded = decodeURIComponent(pathPart);
        dest = decoded.startsWith('/') ? join(repoRoot, decoded) : resolve(dirname(file), decoded);
        if (!existsExact(dest)) {
          problems.push(`${where}  ${target}  →  ${rel(dest)} doesn't exist`);
          continue;
        }
      }
      if (anchor === null || anchor === '') continue;
      if (statSync(dest).isDirectory() || !dest.toLowerCase().endsWith('.md')) continue;
      if (!anchorsOf(dest).has(anchor)) {
        problems.push(`${where}  ${target}  →  no heading "#${anchor}" in ${rel(dest)}`);
      }
    }
  });
}

const scope = `${tracked.length} tracked${existsSync(privateDir) ? `, ${privateFiles.length} in private/` : ', no private/ checkout'}`;
if (problems.length) {
  console.error(`${problems.length} broken link${problems.length === 1 ? '' : 's'} in ${files.length} Markdown files (${scope}):`);
  for (const p of problems) console.error(`  ${p}`);
  process.exit(1);
}
console.log(`${checked} relative links in ${files.length} Markdown files (${scope}): all resolve.`);
