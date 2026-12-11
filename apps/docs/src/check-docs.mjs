// check:docs (D82): every TypeScript example in the docs site's pages, type-checked against today's packages, so an API
// change that breaks a guide fails the gate.
//
// Each page's ```ts and ```typescript blocks become one file in apps/docs/.examples/ (gitignored), which the repo's
// TypeScript checks. apps/docs depends on every package (workspace:^), so `@tpg-kit/…` resolves as it does for a user.
// - A page's first block is the setup, at the top level. Each later block is checked in its own { } scope, inside the
//   one before it: it can use the names of the setup and of every block above it (the guides build on their first
//   example, and some on the one before: "Continue with `parsed` from the last example"), and declare its own again.
// - Imports are taken out of every block and put at the top, read by TypeScript's own parser. Two blocks that import
//   one name differently are an error, and so is an import it can't read.
// - A block that can't compile (a pseudo-signature, say) opts out with `no-check="<why>"` after its language:
//   ```ts no-check="…". Expressive Code reads only the options it knows, so the page renders as before.
// - Each error names the page and its line, not the generated file's.
//
//   node apps/docs/src/check-docs.mjs   (pnpm check:docs)

import { spawnSync } from 'node:child_process';
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
// TypeScript's parser, to read the imports: TypeScript 6, as TypeDoc has it (the repo's TypeScript 7 has no JavaScript API)
import { TypeScript as ts } from 'typedoc';

/** The site's pages. */
const PAGES = new URL('./content/docs/', import.meta.url);

/** Where the checked files go: gitignored, emptied at every run. */
const OUT = new URL('../.examples/', import.meta.url);

/** The page folders this leaves alone: the reference is TypeDoc's, written from the code (reference.mjs). */
const GENERATED = ['reference/'];

/**
 * @typedef {object} Block A TypeScript block in a page.
 * @property {number} line the page's line of its first line of code, from 1
 * @property {string[]} code its lines
 * @property {string | undefined} skip why it opts out, when it does
 *
 * @typedef {object} Import One name a block imports.
 * @property {string} local the name it's known by in the block
 * @property {string} text the import, on its own: `import { a as b } from 'm';`
 * @property {string} what where it's from, to compare two imports of one name
 * @property {number} line its page line
 *
 * @typedef {object} Source Where a generated line comes from: a page's line, or none (the file's own scaffolding).
 * @property {string} text
 * @property {number} [line]
 */

/**
 * Every page, by its path in the pages' folder (`guides/load-datasets.md`), sorted.
 * @returns {string[]}
 */
function pages() {
  return readdirSync(PAGES, { recursive: true, encoding: 'utf8' })
    .map((p) => p.replaceAll('\\', '/'))
    .filter((p) => /\.mdx?$/.test(p) && !GENERATED.some((g) => p.startsWith(g)))
    .sort();
}

/**
 * A page's TypeScript blocks, in order. A fence is three or more backticks or tildes; its info string's first word is
 * the language, and the rest is Expressive Code's options.
 * @param {string} text
 * @returns {Block[]}
 */
export function blocks(text) {
  const lines = text.split(/\r?\n/);
  /** @type {Block[]} */
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    const open = lines[i].match(/^(\s*)(`{3,}|~{3,})\s*([^\s`]*)(.*)$/);
    if (!open) continue;
    const [, indent, fence, lang, meta] = open;
    let end = i + 1;
    while (end < lines.length && !(lines[end].trim().startsWith(fence) && /^(`+|~+)$/.test(lines[end].trim()))) end++;
    if (lang === 'ts' || lang === 'typescript') {
      const skip = meta.match(/(?:^|\s)no-check=(?:"([^"]*)"|'([^']*)'|(\S+))/);
      out.push({
        line: i + 2,
        code: lines.slice(i + 1, end).map((l) => (l.startsWith(indent) ? l.slice(indent.length) : l.trimStart())),
        skip: skip ? (skip[1] ?? skip[2] ?? skip[3] ?? '').trim() : undefined,
      });
    }
    i = end;
  }
  return out;
}

/**
 * A block's imports, read with TypeScript's own parser, so a comment anywhere and every form TypeScript accepts read
 * as it reads them: `import{ x }from'y'`, `import { a } from 'm'; // why`. Each name an import brings in is one import,
 * on the page line its name is on. The imports' own text comes out of the block (a line left with nothing on it goes),
 * so code beside one stays. An import this can't read (a syntax error in it, or `import x = require('…')`) is an
 * error, at its page line, never left out without one.
 * @param {string[]} code
 * @param {number} first the page line of the block's first line
 * @returns {{ imports: Import[], body: Source[], errors: { line: number, message: string }[] }}
 */
export function importsIn(code, first) {
  const text = code.join('\n');
  const file = ts.createSourceFile('block.ts', text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const lineOf = (/** @type {number} */ pos) => first + file.getLineAndCharacterOfPosition(pos).line;
  const syntax = ts.transpileModule(text, { reportDiagnostics: true, fileName: 'block.ts' }).diagnostics ?? [];
  /** @type {Import[]} */
  const imports = [];
  /** @type {{ line: number, message: string }[]} */
  const errors = [];
  const chars = [...text];
  /** @type {Set<number>} the page lines an import is on */
  const importLines = new Set();
  for (const node of file.statements) {
    if (!ts.isImportDeclaration(node) && !ts.isImportEqualsDeclaration(node)) continue;
    const [start, end] = [node.getStart(file), node.end];
    for (let i = start; i < end; i++) if (chars[i] !== '\n') chars[i] = ' ';
    for (let l = lineOf(start); l <= lineOf(end); l++) importLines.add(l);
    const wrong = syntax.find((d) => d.start !== undefined && d.start >= start && d.start < end);
    if (wrong || ts.isImportEqualsDeclaration(node)) {
      const why = wrong ? ts.flattenDiagnosticMessageText(wrong.messageText, ' ') : "write it as import … from '…'";
      errors.push({ line: lineOf(wrong?.start ?? start), message: `can't read this import: ${why}` });
      continue;
    }
    const from = /** @type {import('typedoc').TypeScript.StringLiteral} */ (node.moduleSpecifier).text;
    const attributes = node.attributes ? ` ${node.attributes.getText(file)}` : '';
    const tail = `from '${from}'${attributes};`;
    const clause = node.importClause;
    if (!clause) {
      const own = `import '${from}'${attributes};`;
      imports.push({ local: '', text: own, what: own, line: lineOf(start) });
      continue;
    }
    const typeWord = clause.isTypeOnly ? 'type ' : '';
    if (clause.name) {
      const local = clause.name.text;
      imports.push({ local, text: `import ${typeWord}${local} ${tail}`, what: `default from ${from}`, line: lineOf(clause.name.getStart(file)) });
    }
    const bindings = clause.namedBindings;
    if (bindings && ts.isNamespaceImport(bindings)) {
      const local = bindings.name.text;
      imports.push({ local, text: `import ${typeWord}* as ${local} ${tail}`, what: `* from ${from}`, line: lineOf(bindings.name.getStart(file)) });
    }
    for (const spec of bindings && ts.isNamedImports(bindings) ? bindings.elements : []) {
      const local = spec.name.text;
      const name = spec.propertyName?.getText(file) ?? local;
      imports.push({
        local,
        text: `import ${typeWord}{ ${spec.isTypeOnly ? 'type ' : ''}${name}${name === local ? '' : ` as ${local}`} } ${tail}`,
        what: `${name} from ${from}`,
        line: lineOf(spec.name.getStart(file)),
      });
    }
  }
  const body = chars
    .join('')
    .split('\n')
    .map((line, i) => ({ text: line, line: first + i }))
    .filter((l) => !(importLines.has(l.line) && l.text.trim() === ''));
  return { imports, body, errors };
}

/** Does an import bring in only a type? @param {Import} imp */
const typeOnly = (imp) => /^import type |\{ type /.test(imp.text);

/**
 * A page's blocks as one TypeScript file: the imports, the setup, then each later block in its own scope, inside the
 * one before it. Each line keeps the page line it came from.
 * @param {string} page its path in the repo, for the errors
 * @param {Block[]} pageBlocks
 * @returns {{ lines: Source[], errors: string[] }}
 */
export function program(page, pageBlocks) {
  /** @type {Map<string, Import>} */
  const imports = new Map();
  /** @type {Import[]} */
  const sideEffects = [];
  const errors = [];
  /** @type {Source[][]} */
  const bodies = [];
  for (const block of pageBlocks) {
    if (block.skip !== undefined) {
      if (!block.skip) errors.push(`${page}:${block.line - 1}: no-check needs its reason: no-check="why it can't compile"`);
      continue;
    }
    const found = importsIn(block.code, block.line);
    errors.push(...found.errors.map((e) => `${page}:${e.line}: ${e.message}`));
    for (const imp of found.imports) {
      if (!imp.local) {
        if (!sideEffects.some((e) => e.text === imp.text)) sideEffects.push(imp);
        continue;
      }
      const before = imports.get(imp.local);
      if (!before) imports.set(imp.local, imp);
      else if (before.what !== imp.what) {
        errors.push(`${page}:${imp.line}: imports ${imp.local} as ${imp.what}, but line ${before.line} imports it as ${before.what}`);
      } else if (typeOnly(before) && !typeOnly(imp)) imports.set(imp.local, imp); // a value import covers the type
    }
    bodies.push(found.body);
  }
  const [setup = [], ...later] = bodies;
  return {
    errors,
    lines: [
      ...[...sideEffects, ...imports.values()].map((imp) => ({ text: imp.text, line: imp.line })),
      ...setup,
      ...later.flatMap((body) => [{ text: '{' }, ...body]),
      ...later.map(() => ({ text: '}' })),
      { text: 'export {};' },
    ],
  };
}

/** The examples' compiler options: the repo's strict base, with the DOM, as a browser app has it. */
const TSCONFIG = {
  extends: '@tpg-kit/tsconfig/base.json',
  compilerOptions: {
    lib: ['ES2023', 'DOM', 'DOM.Iterable'],
    types: [],
    // an example declares what it shows, and may not use all of it
    noUnusedLocals: false,
    noUnusedParameters: false,
  },
  include: ['*.ts'],
};

function main() {
  const start = performance.now();
  rmSync(OUT, { recursive: true, force: true });
  mkdirSync(OUT, { recursive: true });
  writeFileSync(new URL('tsconfig.json', OUT), `${JSON.stringify(TSCONFIG, null, 2)}\n`);
  /** @type {Map<string, { page: string, lines: Source[] }>} */
  const files = new Map();
  const errors = [];
  let checked = 0;
  for (const page of pages()) {
    const pageBlocks = blocks(readFileSync(new URL(page, PAGES), 'utf8'));
    if (!pageBlocks.length) continue;
    const result = program(`apps/docs/src/content/docs/${page}`, pageBlocks);
    errors.push(...result.errors);
    checked += pageBlocks.filter((b) => b.skip === undefined).length;
    const file = `${page.replace(/\.mdx?$/, '').replaceAll('/', '--')}.ts`;
    files.set(file, { page: `apps/docs/src/content/docs/${page}`, lines: result.lines });
    writeFileSync(new URL(file, OUT), `${result.lines.map((l) => l.text).join('\n')}\n`);
  }

  // the repo's TypeScript (apps/docs's devDependency, the catalog's), run as its own `tsc` command runs it
  const require = createRequire(import.meta.url);
  const manifest = require.resolve('typescript/package.json');
  const tsc = fileURLToPath(new URL(require(manifest).bin.tsc, pathToFileURL(manifest)));
  const run = spawnSync(process.execPath, [tsc, '-p', fileURLToPath(new URL('tsconfig.json', OUT)), '--pretty', 'false'], { encoding: 'utf8' });
  const output = `${run.stdout ?? ''}${run.stderr ?? ''}`;
  const checkerErrors = errors.length;
  for (const line of output.split(/\r?\n/).filter(Boolean)) {
    const m = line.match(/^(.*?)\((\d+),(\d+)\): (error .*)$/);
    const name = m?.[1].replaceAll('\\', '/').split('/').pop();
    const file = name ? files.get(name) : undefined;
    const source = file && m ? file.lines[Number(m[2]) - 1] : undefined;
    // an error's own further lines are indented; an error outside a page's lines (in a package, or in the file's
    // scaffolding) still fails the check, as TypeScript wrote it
    if (/^\s/.test(line) && errors.length > checkerErrors) errors[errors.length - 1] += `\n${line}`;
    else errors.push(file && m && source?.line ? `${file.page}:${source.line}: ${m[4]}` : line);
  }
  if (run.status !== 0 && !errors.length) errors.push(`TypeScript exited with ${run.status ?? run.signal}: ${output.trim() || 'no output'}`);

  const seconds = ((performance.now() - start) / 1000).toFixed(1);
  if (!errors.length) {
    console.log(`check:docs: the ${checked} TypeScript examples in ${files.size} pages compile (${seconds} s).`);
    return;
  }
  console.log(errors.join('\n'));
  console.log(
    `\ncheck:docs: ${errors.length} error${errors.length === 1 ? '' : 's'} in the docs' examples (${seconds} s). A guide whose example stops compiling is a guide to fix in the same change.`,
  );
  process.exitCode = 1;
}

if (import.meta.main) main();
