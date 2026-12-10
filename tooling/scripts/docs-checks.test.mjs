// node --test: the pure parts of check:api's diff (apps/docs/src/api.mjs) and of check:docs (apps/docs/src/check-docs.mjs).
// What TypeDoc and TypeScript make of the packages and the pages, the checks themselves show (pnpm check:api,
// pnpm check:docs).

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { diff } from '../../apps/docs/src/api.mjs';
import { blocks, importsIn, program } from '../../apps/docs/src/check-docs.mjs';

const fence = '```';

/** A report, as api.mjs writes one: a section per entry point, a ts block of declarations, then the types they use. */
const reportOf = (/** @type {string[]} */ lines, /** @type {string[]} */ used = []) =>
  [
    '# @tpg-kit/x',
    '',
    'Generated…',
    '',
    '## @tpg-kit/x',
    '',
    `${fence}ts`,
    ...lines,
    fence,
    ...(used.length ? ['', "### Types it uses but doesn't export", '', `${fence}ts`, ...used, fence] : []),
    '',
  ].join('\n');

test('check:api: the same report has no diff', () => {
  const text = reportOf(['function a(x: number): void;']);
  assert.deepEqual(diff(text, text), { lines: [], reordered: [] });
});

test("check:api: a changed declaration is a line out and a line in, under its section; a member, under its declaration's first line", () => {
  const before = reportOf([
    'function a(x: number): void;',
    'interface Options {',
    '  limit: number;',
    '  name: string;',
    '}',
    'interface Other {',
    '  name: string;',
    '}',
  ]);
  const after = reportOf([
    'function a(x: string): void;',
    'interface Options {',
    '  label: string;',
    '  limit: number;',
    '}',
    'interface Other {',
    '  name: string;',
    '}',
  ]);
  assert.deepEqual(diff(before, after).lines, [
    '## @tpg-kit/x',
    '- function a(x: number): void;',
    '+ function a(x: string): void;',
    '  interface Options {',
    '-   name: string;',
    '+   label: string;',
  ]);
});

test("check:api: a change inside a type the package uses but doesn't export is a line out and a line in, under its part", () => {
  const before = reportOf(['function a(r: Resolver): void;'], ['type Resolver = () => string | undefined;']);
  const after = reportOf(['function a(r: Resolver): void;'], ['type Resolver = () => string;']);
  assert.deepEqual(diff(before, after).lines, [
    '## @tpg-kit/x',
    "  ### Types it uses but doesn't export",
    '- type Resolver = () => string | undefined;',
    '+ type Resolver = () => string;',
  ]);
});

test('check:api: overloads in a new order are shown, every one of them, in the new order, and named', () => {
  const before = reportOf(['function a(x: number): void;', 'function a(x: string): void;', 'function b(): void;']);
  const after = reportOf(['function a(x: string): void;', 'function a(x: number): void;', 'function b(): void;']);
  assert.deepEqual(diff(before, after), {
    lines: ['## @tpg-kit/x', '~ function a(x: string): void;', '~ function a(x: number): void;'],
    reordered: ['function a'],
  });
  const methods = (/** @type {string[]} */ order) => reportOf(['class C {', ...order, '}']);
  assert.deepEqual(diff(methods(['  m(x: number): void;', '  m(x: string): void;']), methods(['  m(x: string): void;', '  m(x: number): void;'])), {
    lines: ['## @tpg-kit/x', '  class C {', '~   m(x: string): void;', '~   m(x: number): void;'],
    reordered: ['m in class C'],
  });
});

test('check:api: an added or a removed export is one line', () => {
  const before = reportOf(['const A: 1;', 'function b(): void;']);
  assert.deepEqual(diff(before, reportOf(['const A: 1;', 'function b(): void;', 'function c(): void;'])).lines, ['## @tpg-kit/x', '+ function c(): void;']);
  assert.deepEqual(diff(before, reportOf(['function b(): void;'])).lines, ['## @tpg-kit/x', '- const A: 1;']);
});

test('check:docs: blocks are the ts and typescript fences, with the page line of their first line, their indent taken off', () => {
  const page = [
    '# A page',
    '',
    `${fence}ts`,
    'const a = 1;',
    fence,
    '',
    `${fence}bash`,
    'pnpm install',
    fence,
    '- a list:',
    '',
    `  ${fence}typescript title="x.ts"`,
    '  const b = 2;',
    `  ${fence}`,
  ].join('\n');
  assert.deepEqual(blocks(page), [
    { line: 4, code: ['const a = 1;'], skip: undefined },
    { line: 13, code: ['const b = 2;'], skip: undefined },
  ]);
});

test('check:docs: a block opts out with no-check="<why>" in its options', () => {
  const page = [`${fence}ts no-check="a pseudo-signature"`, 'function f(…)', fence, `${fence}ts title="a" no-check=reason`, 'x', fence].join('\n');
  assert.deepEqual(
    blocks(page).map((b) => b.skip),
    ['a pseudo-signature', 'reason'],
  );
});

test("check:docs: an import's names, one import each, on the page line each name is on; its lines leave the block", () => {
  const code = ['import {', '  openWorking, toCsv as csv,', '  type Dataset,', "} from '@tpg-kit/import';", 'openWorking();'];
  const { imports, body, errors } = importsIn(code, 10);
  assert.deepEqual(
    imports.map(({ local, text, line }) => ({ local, text, line })),
    [
      { local: 'openWorking', text: "import { openWorking } from '@tpg-kit/import';", line: 11 },
      { local: 'csv', text: "import { toCsv as csv } from '@tpg-kit/import';", line: 11 },
      { local: 'Dataset', text: "import { type Dataset } from '@tpg-kit/import';", line: 12 },
    ],
  );
  assert.deepEqual(body, [{ text: 'openWorking();', line: 14 }]);
  assert.deepEqual(errors, []);
  assert.deepEqual(
    importsIn(["import type { HostLeaderboardRow } from '@tpg-kit/scoring';"], 3).imports.map((i) => i.text),
    ["import type { HostLeaderboardRow } from '@tpg-kit/scoring';"],
  );
});

test('check:docs: imports are read as TypeScript reads them: no spaces, comments anywhere, default and namespace imports', () => {
  const code = [
    "import{ x }from'y' // why",
    'import def, { a, /* b, */ c as d } from "m"; /* note */',
    "import * as ns from 'n';",
    "import 'side';",
    "import { e } from 'm'; const f = e;",
  ];
  const { imports, body, errors } = importsIn(code, 1);
  assert.deepEqual(errors, []);
  assert.deepEqual(
    imports.map((i) => `${i.line} ${i.local || '-'} ${i.text}`),
    [
      "1 x import { x } from 'y';",
      "2 def import def from 'm';",
      "2 a import { a } from 'm';",
      "2 d import { c as d } from 'm';",
      "3 ns import * as ns from 'n';",
      "4 - import 'side';",
      "5 e import { e } from 'm';",
    ],
  );
  // what's beside an import stays, comments too
  assert.deepEqual(
    body.map((l) => `${l.line} ${l.text.trim()}`),
    ['1 // why', '2 /* note */', '5 const f = e;'],
  );
});

test("check:docs: an import it can't read is an error on its page line, never dropped without one", () => {
  const { errors } = program('page.md', [{ line: 4, code: ['const ok = 1;', "import { a from 'm';", "import fs = require('fs');"], skip: undefined }]);
  assert.deepEqual(errors, ["page.md:5: can't read this import: ',' expected.", "page.md:6: can't read this import: write it as import … from '…'"]);
});

test('check:docs: the setup at the top level, each later block in a scope inside the one before; imports first, each name once', () => {
  const pageBlocks = [
    { line: 2, code: ["import { a } from 'm';", 'const x = a();'], skip: undefined },
    { line: 6, code: ["import { a, b } from 'm';", 'const y = b(x);'], skip: undefined },
    { line: 10, code: ['const x = y;'], skip: 'not checked' },
    { line: 14, code: ['const x = y;'], skip: undefined },
  ];
  const { lines, errors } = program('page.md', pageBlocks);
  assert.deepEqual(errors, []);
  assert.deepEqual(
    lines.map((l) => l.text),
    ["import { a } from 'm';", "import { b } from 'm';", 'const x = a();', '{', 'const y = b(x);', '{', 'const x = y;', '}', '}', 'export {};'],
  );
  assert.deepEqual(
    lines.map((l) => l.line),
    [2, 6, 3, undefined, 7, undefined, 14, undefined, undefined, undefined],
  );
});

test('check:docs: two imports of one name from different places, and a no-check without its reason, are errors', () => {
  const { errors } = program('page.md', [
    { line: 2, code: ["import { a } from 'm';"], skip: undefined },
    { line: 6, code: ["import { a } from 'n';"], skip: undefined },
    { line: 10, code: ['x'], skip: '' },
  ]);
  assert.deepEqual(errors, [
    'page.md:6: imports a as a from n, but line 2 imports it as a from m',
    'page.md:9: no-check needs its reason: no-check="why it can\'t compile"',
  ]);
});

test('check:docs: a value import of a name a block imported as a type covers both', () => {
  const { lines } = program('page.md', [
    { line: 2, code: ["import { type A } from 'm';"], skip: undefined },
    { line: 6, code: ["import { A } from 'm';"], skip: undefined },
  ]);
  assert.equal(lines[0].text, "import { A } from 'm';");
});
