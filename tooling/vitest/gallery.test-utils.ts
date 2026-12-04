// The gallery's coverage check: every component a ui package exports has a gallery entry, or
// a written reason why not. Each package's src/gallery.test.ts calls `galleryCoverageTests` with its
// main entry (`import * as entry from './index'`), its `./gallery` entries and its __fixtures__
// folder. The rule: a component is a value export whose name starts with
// a capital letter and that is a function but not a class (so not `RegistryError`, and not a Solid
// context, which is an object).
//
// `gaps` lists the components that have no entry YET. A component on it fails the test the moment it
// gets an entry, so the list only shrinks.
//
// `covers` is checked, not taken on trust: a component is in one entry's `covers` only, the package's
// gallery file imports every name an entry covers, and an entry has at most three states per
// component it covers, so it covers one at least. `unexported` names the
// components a package doesn't export but the gallery must show (the shell's frame: Nav, UserChip,
// AuthCallback, ShortRedirect); they count as components like the exported ones.
//
// Structural types, not @tpg-kit/ui's GalleryEntry: this folder imports no workspace package.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

export interface CoverageState {
  id: string;
  title: string;
  golden?: string;
  widths?: readonly string[];
}

export interface CoverageEntry {
  id: string;
  title: string;
  covers: readonly string[];
  frame: string;
  height?: number;
  states: readonly CoverageState[];
}

export interface GalleryCoverage {
  /** The package's short name (`ui`, `map`, `widgets`, `shell`): every entry id starts with `<pkg>/`. */
  pkg: string;
  /** The package's main entry, as a namespace. */
  entry: Record<string, unknown>;
  /** Its `./gallery` entries. */
  gallery: readonly CoverageEntry[];
  /**
   * Its gallery files (absolute): `src/gallery.tsx`, and every file it's split into. An entry covers
   * only names one of them imports.
   */
  galleryFiles: readonly string[];
  /** The package's __fixtures__ folder (absolute): each state's `golden` names a case in one of its goldens. */
  fixtures: string;
  /**
   * Components the main entry doesn't export that the gallery must show anyway, by name, each
   * imported from its module: an entry covers them by that name, or they're exempt or a gap.
   */
  unexported?: Readonly<Record<string, unknown>>;
  /** Components that need no entry, each with the reason. */
  exempt?: Readonly<Record<string, string>>;
  /** Components with no entry yet. */
  gaps?: readonly string[];
}

/** At most this many states per component an entry covers. */
export const MAX_STATES_PER_COMPONENT = 3;

const FRAMES = ['inline', 'block', 'fill', 'overlay'];
const WIDTHS = ['desktop', 'phone'];
const KEBAB = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

const isClass = (fn: unknown) => typeof fn === 'function' && /^class[\s{]/.test(Function.prototype.toString.call(fn));
/** A component: a capitalised name for a function that isn't a class. */
const isComponent = (name: string, value: unknown) => /^[A-Z]/.test(name) && typeof value === 'function' && !isClass(value);

/** The components of a main entry: capitalised function exports that aren't classes, sorted. */
export function exportedComponents(entry: Record<string, unknown>): string[] {
  return Object.keys(entry)
    .filter((name) => isComponent(name, entry[name]))
    .sort();
}

/**
 * The code without its comments, read in one pass so that a comment's text never counts: a `/*` in a
 * line comment (`// src/*.cases.ts`) starts nothing, and a `//` in a string or a block comment ends
 * nothing. Strings are kept as they are, so an import's specifier stays readable; with
 * `emptyStrings`, each string keeps its quotes and loses its text (a template literal its `${…}`
 * too), so nothing written inside one reads as code. (Regular-expression literals aren't recognised:
 * one holding a quote can hide the code after it. A gallery file's imports come first.)
 */
export function withoutComments(text: string, { emptyStrings = false }: { emptyStrings?: boolean } = {}): string {
  let out = '';
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    const next = text[i + 1];
    if (c === '/' && next === '/') {
      while (i < text.length && text[i] !== '\n') i++;
    } else if (c === '/' && next === '*') {
      const end = text.indexOf('*/', i + 2);
      i = end < 0 ? text.length : end + 2;
      out += ' ';
    } else if (c === "'" || c === '"' || c === '`') {
      let j = i + 1;
      while (j < text.length && text[j] !== c) j += text[j] === '\\' ? 2 : 1;
      out += emptyStrings ? c + c : text.slice(i, j + 1);
      i = j + 1;
    } else {
      out += c;
      i++;
    }
  }
  return out;
}

/**
 * The names a module's static imports bring in as values: a named import by the name it's exported
 * under (`Map` for `{ Map as MapComponent }`), a default import by its local name. Type-only imports
 * (`import type`, `{ type X }`) and namespace imports bring in no name. Comments are skipped, and
 * so is every string's text: an import written inside a string (a sample, an entry's notes) is no
 * import. Its own specifier is emptied too (`from ''`), which the pattern allows.
 */
export function galleryImports(text: string): Set<string> {
  const code = withoutComments(text, { emptyStrings: true });
  const names = new Set<string>();
  for (const m of code.matchAll(/\bimport\s+(?!type\s)([\w$\s,{}*]*?)\s*from\s*(?:''|"")/g)) {
    const clause = m[1] ?? '';
    const braces = /\{([^}]*)\}/.exec(clause);
    const head = clause.replace(/\{[^}]*\}/, '').replace(/\*\s*as\s+[\w$]+/, '');
    const local = head.split(',')[0]?.trim();
    if (local && /^[\w$]+$/.test(local)) names.add(local);
    for (const part of braces?.[1]?.split(',') ?? []) {
      const spec = part.trim();
      if (!spec || /^type\s/.test(spec)) continue;
      const imported = spec.split(/\s+as\s+/)[0]?.trim();
      if (imported && imported !== 'default') names.add(imported);
    }
  }
  return names;
}

/**
 * Every golden case id in a __fixtures__ folder: the keys of each `*goldens*.json`'s `cases` object
 * (the equivalence goldens), or its top-level keys (the stores' and the map's goldens).
 */
export function goldenIds(fixtures: string): Set<string> {
  const ids = new Set<string>();
  for (const file of readdirSync(fixtures)) {
    if (!/goldens[^/]*\.json$/.test(file)) continue;
    const json = JSON.parse(readFileSync(join(fixtures, file), 'utf8')) as Record<string, unknown>;
    const cases = json.cases && typeof json.cases === 'object' && !Array.isArray(json.cases) ? (json.cases as Record<string, unknown>) : json;
    for (const id of Object.keys(cases)) ids.add(id);
  }
  return ids;
}

/**
 * What's wrong with the coverage: a component without an entry, a component in two entries' covers,
 * a covered name the gallery files don't import (`imported`: their galleryImports), or a list that
 * names the wrong thing.
 */
export function coverageProblems(
  c: Pick<GalleryCoverage, 'entry' | 'gallery' | 'unexported' | 'exempt' | 'gaps'> & { imported: ReadonlySet<string> },
): string[] {
  const problems: string[] = [];
  const exported = new Set(exportedComponents(c.entry));
  const unexported = c.unexported ?? {};
  const components = new Set(exported);
  for (const [name, value] of Object.entries(unexported)) {
    if (name in c.entry) problems.push(`unexported ${name} is exported by the main entry: take it off the unexported list`);
    else if (!isComponent(name, value)) problems.push(`unexported ${name} isn't a component (a capitalised function)`);
    else components.add(name);
  }
  const exempt = c.exempt ?? {};
  const gaps = new Set(c.gaps ?? []);
  const covered = new Map<string, string>();
  for (const e of c.gallery)
    for (const name of e.covers) {
      const other = covered.get(name);
      if (other !== undefined) {
        problems.push(
          other === e.id ? `${e.id} covers ${name} twice` : `${e.id} covers ${name}, which ${other} covers already: a component is in one entry's covers`,
        );
        continue;
      }
      covered.set(name, e.id);
      if (!(name in c.entry) && !(name in unexported)) problems.push(`${e.id} covers ${name}, which the main entry doesn't export`);
      else if (!components.has(name)) problems.push(`${e.id} covers ${name}, which isn't a component (a capitalised function)`);
      else if (!c.imported.has(name)) problems.push(`${e.id} covers ${name}, which the package's gallery file doesn't import`);
    }
  for (const [name, reason] of Object.entries(exempt)) {
    if (!components.has(name)) problems.push(`exempt ${name} isn't an exported component`);
    if (covered.has(name)) problems.push(`exempt ${name} has an entry: take it off the exempt list`);
    if (!reason.trim()) problems.push(`exempt ${name} gives no reason`);
    if (gaps.has(name)) problems.push(`${name} is both exempt and a gap`);
  }
  for (const name of gaps) {
    if (!components.has(name)) problems.push(`gap ${name} isn't an exported component`);
    if (covered.has(name)) problems.push(`gap ${name} has an entry now: take it off the gaps`);
  }
  for (const name of components)
    if (!covered.has(name) && !(name in exempt) && !gaps.has(name))
      problems.push(`${name} is ${exported.has(name) ? 'exported' : 'on the unexported list'} but has no gallery entry (add one, or exempt it with a reason)`);
  return problems;
}

/** What's wrong with the entries themselves: ids, titles, frames, states, widths and goldens. */
export function entryProblems(pkg: string, gallery: readonly CoverageEntry[], goldens: ReadonlySet<string>): string[] {
  const problems: string[] = [];
  const ids = new Set<string>();
  for (const e of gallery) {
    const [prefix, name, ...rest] = e.id.split('/');
    if (prefix !== pkg || !name || rest.length || !KEBAB.test(name)) problems.push(`entry id ${JSON.stringify(e.id)} isn't ${pkg}/<lower-case-dashed>`);
    if (ids.has(e.id)) problems.push(`entry id ${e.id} is used twice`);
    ids.add(e.id);
    if (!e.title.trim()) problems.push(`${e.id} has no title`);
    if (!FRAMES.includes(e.frame)) problems.push(`${e.id}'s frame ${JSON.stringify(e.frame)} isn't one of ${FRAMES.join(', ')}`);
    if (e.height !== undefined && !(Number.isFinite(e.height) && e.height > 0)) problems.push(`${e.id}'s height isn't a positive number`);
    if (e.states.length === 0) problems.push(`${e.id} has no states`);
    // The cap counts each covered name once (coverageProblems reports one covered twice).
    const most = MAX_STATES_PER_COMPONENT * new Set(e.covers).size;
    if (most === 0) problems.push(`${e.id} covers no component: name the ones it shows`);
    else if (e.states.length > most)
      problems.push(`${e.id} has ${e.states.length} states; at most ${most} (${MAX_STATES_PER_COMPONENT} per component it covers)`);
    const stateIds = new Set<string>();
    for (const s of e.states) {
      if (!KEBAB.test(s.id)) problems.push(`${e.id}: state id ${JSON.stringify(s.id)} isn't lower-case-dashed`);
      if (stateIds.has(s.id)) problems.push(`${e.id}: state id ${s.id} is used twice`);
      stateIds.add(s.id);
      if (!s.title.trim()) problems.push(`${e.id}/${s.id} has no title`);
      if (s.golden !== undefined && !goldens.has(s.golden)) problems.push(`${e.id}/${s.id}: golden ${JSON.stringify(s.golden)} isn't a case in __fixtures__`);
      if (s.widths !== undefined) {
        if (s.widths.length === 0) problems.push(`${e.id}/${s.id} is shown at no width`);
        for (const w of s.widths) if (!WIDTHS.includes(w)) problems.push(`${e.id}/${s.id}: width ${JSON.stringify(w)} isn't desktop or phone`);
      }
    }
  }
  return problems;
}

/** The names the gallery files import (galleryImports of each). */
export function importedByGallery(files: readonly string[]): Set<string> {
  const names = new Set<string>();
  for (const file of files) for (const name of galleryImports(readFileSync(file, 'utf8'))) names.add(name);
  return names;
}

/** The package's gallery tests: coverage, then the entries' shape and goldens. */
export function galleryCoverageTests(c: GalleryCoverage): void {
  describe(`the gallery (@tpg-kit/${c.pkg}/gallery)`, () => {
    it('shows every exported component, or says why not', () => {
      expect(exportedComponents(c.entry).length).toBeGreaterThan(0);
      expect(c.galleryFiles.length).toBeGreaterThan(0);
      expect(coverageProblems({ ...c, imported: importedByGallery(c.galleryFiles) })).toEqual([]);
    });

    it('has well-formed entries, and every golden it names exists', () => {
      const goldens = goldenIds(c.fixtures);
      expect(goldens.size).toBeGreaterThan(0);
      expect(c.gallery.length).toBeGreaterThan(0);
      expect(entryProblems(c.pkg, c.gallery, goldens)).toEqual([]);
    });
  });
}
