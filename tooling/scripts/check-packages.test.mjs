// node --test: tooling/scripts/check-packages.mjs (`pnpm test:tooling`). Each test lays out a
// workspace under the OS temp folder with copies of check-packages.mjs and layers.cjs and runs it.

import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { copyFromRepo, runNode, tempDir, write } from './test-helpers.mjs';

const BOTH = 'tsc -p tsconfig.json && tsc -p tsconfig.test.json';

/** Lays out packages/<folder> for each entry, its `files` written in it and the rest its package.json (`packageFiles`: that one's "files"), and `extra` files at the root; runs the check; returns folder -> problems. */
function check(t, packages, extra = {}) {
  const dir = tempDir(t, 'packages');
  copyFromRepo(
    dir,
    'tooling/scripts/check-packages.mjs',
    'tooling/layers.cjs',
    'tooling/tsconfig/base.json',
    'tooling/tsconfig/core.json',
    'tooling/tsconfig/core-test.json',
  );
  write(dir, 'pnpm-workspace.yaml', 'packages:\n  - packages/*\n');
  for (const [file, content] of Object.entries(extra)) write(dir, file, content);
  for (const [folder, { exports = './src/index.ts', typecheck = BOTH, files = {}, packageFiles, ...fields }] of Object.entries(packages)) {
    const json = { name: `@tpg-kit/${folder}`, private: true, exports, scripts: { typecheck }, files: packageFiles, ...fields };
    write(dir, `packages/${folder}/package.json`, JSON.stringify(json, null, 2));
    write(dir, `packages/${folder}/README.md`, `# ${folder}\n`);
    write(dir, `packages/${folder}/src/index.ts`, 'export {};\n');
    for (const [file, content] of Object.entries(files)) write(dir, `packages/${folder}/${file}`, content);
  }
  const r = runNode(join(dir, 'tooling/scripts/check-packages.mjs'), [], { cwd: dir });
  const problems = new Map();
  let current = null;
  for (const line of r.out.split(/\r?\n/)) {
    const pkgLine = line.match(/^ {2}packages\/(\S+)$/);
    if (pkgLine) {
      current = pkgLine[1];
      problems.set(current, []);
    } else if (current && line.startsWith('    - ')) {
      problems.get(current).push(line.slice(6));
    }
  }
  return { r, of: (folder) => problems.get(folder) ?? [] };
}

test('exports: the conditions shorthand is "."; mixing it with subpaths is an error', (t) => {
  const { r, of } = check(t, {
    shorthand: { exports: { import: './src/index.ts' } },
    nested: { exports: { '.': { types: './src/index.ts', import: './src/index.ts' } } },
    plain: { exports: './src/index.ts' },
    elsewhere: { exports: { import: './dist/index.js' } },
    mixed: { exports: { '.': './src/index.ts', import: './src/index.ts' } },
    empty: { exports: {} },
  });
  for (const ok of ['shorthand', 'nested', 'plain']) assert.deepEqual(of(ok), [], `${ok}: ${r.out}`);
  assert.match(of('elsewhere').join('\n'), /exports\["\."\] points at \.\/dist\/index\.js, it must point at \.\/src\/index\.ts/);
  assert.match(of('mixed').join('\n'), /exports mixes "\." subpaths and conditions/);
  assert.match(of('empty').join('\n'), /has no exports\["\."\]/);
  assert.equal(r.code, 1);
});

test('a core package typechecks with exactly `tsc -p tsconfig.json && tsc -p tsconfig.test.json`', (t) => {
  // Each of these exits 0 with a type error in the program, or hides a failing first tsc: tsc
  // takes its flags in any case and abbreviated, and the last project it's given wins.
  const rejected = {
    lastProjectWins: 'tsc -p tsconfig.json --p other.json && tsc -p tsconfig.test.json',
    upperP: 'tsc -p tsconfig.json --P other.json && tsc -p tsconfig.test.json',
    upperProject: 'tsc -p tsconfig.json && tsc -p tsconfig.test.json --PROJECT other.json',
    mixedProject: 'tsc --Project other.json -p tsconfig.json && tsc -p tsconfig.test.json',
    oneCommand: 'tsc -p tsconfig.json -p tsconfig.test.json',
    version: 'tsc -p tsconfig.json --v && tsc -p tsconfig.test.json --V',
    help: 'tsc -p tsconfig.json --h && tsc -p tsconfig.test.json --H',
    question: 'tsc -p tsconfig.json --? && tsc -p tsconfig.test.json',
    noCheck: 'tsc -p tsconfig.json --noCheck && tsc -p tsconfig.test.json',
    noCheckCase: 'tsc -p tsconfig.json && tsc --nocheck -p tsconfig.test.json',
    listFilesOnly: 'tsc -p tsconfig.json && tsc -p tsconfig.test.json --listFilesOnly',
    build: 'tsc -b -p tsconfig.json && tsc -p tsconfig.test.json',
    newline: 'tsc -p tsconfig.json\ntsc -p tsconfig.test.json',
    or: 'tsc -p tsconfig.json || tsc -p tsconfig.test.json',
    semi: 'tsc -p tsconfig.json; tsc -p tsconfig.test.json',
    background: 'tsc -p tsconfig.json & tsc -p tsconfig.test.json',
    pipe: `${BOTH} | cat`,
    runtimeOnly: 'tsc -p tsconfig.json',
    three: `${BOTH} && tsc -p tsconfig.worker.json`,
    spelled: 'tsc -p ./tsconfig.json && tsc --project ./tsconfig.test.json',
    swapped: 'tsc -p tsconfig.test.json && tsc -p tsconfig.json',
    doubleSpace: 'tsc -p tsconfig.json  && tsc -p tsconfig.test.json',
    harmlessFlag: 'tsc -p tsconfig.json --pretty && tsc -p tsconfig.test.json',
  };
  const { r, of } = check(t, {
    ...Object.fromEntries(Object.entries(rejected).map(([f, typecheck]) => [f.toLowerCase(), { typecheck }])),
    exact: { typecheck: BOTH },
    padded: { typecheck: `  ${BOTH}\t` },
    // not core: an adapter and tokens may run one program
    browser: { typecheck: 'tsc -p tsconfig.json' },
    tokens: { typecheck: 'tsc -p tsconfig.json' },
  });
  for (const ok of ['exact', 'padded', 'browser', 'tokens']) assert.deepEqual(of(ok), [], `${ok}: ${r.out}`);
  for (const f of Object.keys(rejected)) {
    const problems = of(f.toLowerCase());
    assert.equal(problems.length, 1, `${f}: ${r.out}`);
    assert.ok(problems[0].includes(`must be exactly \`${BOTH}\``), `${f}: ${r.out}`);
  }
  assert.equal(r.code, 1);
});

test('a core package whose tsconfig sets "noCheck": true, itself or through extends, fails', (t) => {
  const json = (o) => JSON.stringify(o, null, 2);
  const { r, of } = check(t, {
    own: { files: { 'tsconfig.json': json({ compilerOptions: { noCheck: true } }) } },
    tests: { files: { 'tsconfig.test.json': '{\n  // tests\n  "compilerOptions": { "noCheck": true, },\n}\n' } },
    based: {
      files: {
        'base.json': json({ compilerOptions: { noCheck: true } }),
        'tsconfig.json': json({ extends: './base.json' }),
      },
    },
    deeper: {
      files: {
        'a.json': json({ compilerOptions: { noCheck: true } }),
        'b.json': json({ extends: './a' }),
        'tsconfig.test.json': json({ extends: ['./other.json', './b.json'] }),
        'other.json': json({ compilerOptions: { strict: true } }),
      },
    },
    // controls
    overridden: {
      files: {
        'base.json': json({ compilerOptions: { noCheck: true } }),
        'tsconfig.json': json({ extends: './base.json', compilerOptions: { noCheck: false } }),
      },
    },
    earlierbase: {
      files: {
        'a.json': json({ compilerOptions: { noCheck: true } }),
        'b.json': json({ compilerOptions: { noCheck: false } }),
        'tsconfig.json': json({ extends: ['./a.json', './b.json'] }), // the last base wins
      },
    },
    plain: {
      files: {
        'tsconfig.json': json({ extends: '@tpg-kit/tsconfig/core.json' }),
        'tsconfig.test.json': json({ extends: '@tpg-kit/tsconfig/core-test.json' }),
      },
    },
    unresolved: { files: { 'tsconfig.json': json({ extends: 'some-package/tsconfig.json' }) } },
  });
  for (const bad of ['own', 'tests', 'based', 'deeper']) {
    assert.equal(of(bad).length, 1, `${bad}: ${r.out}`);
    assert.match(of(bad)[0], /sets "noCheck": true \(itself or through "extends"\)/, `${bad}: ${r.out}`);
  }
  for (const ok of ['overridden', 'earlierbase', 'plain', 'unresolved']) assert.deepEqual(of(ok), [], `${ok}: ${r.out}`);
});

test('noCheck through @tpg-kit/tsconfig, through a package Node resolves; an unreadable tsconfig; an extends cycle', (t) => {
  const json = (o) => JSON.stringify(o, null, 2);
  const { r, of } = check(
    t,
    {
      viamap: { files: { 'tsconfig.json': json({ extends: '@tpg-kit/tsconfig/nocheck.json' }) } },
      viapackage: { files: { 'tsconfig.test.json': json({ extends: 'shared-config/tsconfig.json' }) } },
      unreadable: { files: { 'tsconfig.json': '{ "compilerOptions": { "strict": true,\n' } },
      cycle: {
        files: {
          'tsconfig.json': json({ extends: './a.json' }),
          'a.json': json({ extends: './tsconfig.json' }), // tsc reports this one itself
        },
      },
    },
    {
      'tooling/tsconfig/nocheck.json': json({ compilerOptions: { noCheck: true } }),
      'node_modules/shared-config/package.json': json({ name: 'shared-config', version: '1.0.0' }),
      'node_modules/shared-config/tsconfig.json': json({ compilerOptions: { noCheck: true } }),
    },
  );
  for (const bad of ['viamap', 'viapackage']) assert.match(of(bad).join('\n'), /sets "noCheck": true/, `${bad}: ${r.out}`);
  assert.match(of('unreadable').join('\n'), /tsconfig\.json can't be read/, r.out);
  assert.deepEqual(of('cycle'), [], r.out);
});

test('a core package that names typescript takes "catalog:", in every dependency field', (t) => {
  const FIELDS = ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies'];
  const packages = {
    linked: { devDependencies: { typescript: 'link:../../elsewhere' } },
    none: {},
    browser: { typecheck: 'tsc -p tsconfig.json', devDependencies: { typescript: '5.9.3' } }, // an adapter: not core
  };
  const folder = (kind, field) => `${kind}-${field.toLowerCase()}`; // folder names are lower case
  for (const field of FIELDS) {
    packages[folder('pinned', field)] = { [field]: { typescript: '5.9.3' } };
    packages[folder('catalog', field)] = { [field]: { typescript: 'catalog:' } };
  }
  const { r, of } = check(t, packages);
  for (const [bad, field] of [['linked', 'devDependencies'], ...FIELDS.map((f) => [folder('pinned', f), f])]) {
    const want = new RegExp(`its ${field} has typescript "[^"]+": a core package that names typescript takes "catalog:"`);
    assert.match(of(bad).join('\n'), want, `${bad}: ${r.out}`);
  }
  for (const ok of ['none', 'browser', ...FIELDS.map((f) => folder('catalog', f))]) assert.deepEqual(of(ok), [], `${ok}: ${r.out}`);
});

/** What a public package's package.json says, for npm (D85). */
const open = (folder, fields = {}) => ({
  private: undefined,
  exports: { '.': './src/index.ts' },
  packageFiles: ['dist'],
  homepage: `https://tpg-kit.odder.dev/reference/${folder}/`,
  repository: { type: 'git', url: 'git+https://github.com/Odder/tpg-kit.git', directory: `packages/${folder}` },
  publishConfig: { access: 'public', exports: { '.': './dist/index.js' } },
  ...fields,
});

test('a public package has what npm needs, and depends only on public packages (D85)', (t) => {
  const entries = { '.': './src/index.ts', './rules': './src/deep/rules.ts', './testing/stream': './src/stream.test-utils.ts' };
  const { r, of } = check(t, {
    good: open('good', {
      exports: entries,
      publishConfig: { access: 'public', exports: { '.': './dist/index.js', './rules': './dist/deep/rules.js' } },
      dependencies: { '@tpg-kit/other': 'workspace:^', yaml: 'catalog:' },
      devDependencies: { '@tpg-kit/closed': 'workspace:^' },
    }),
    other: open('other'),
    closed: { dependencies: { '@tpg-kit/good': 'workspace:^' } },
    bare: { private: undefined, exports: { '.': './src/index.ts' } },
    helper: open('helper', {
      exports: entries,
      publishConfig: { access: 'public', exports: { '.': './dist/index.js', './testing/stream': './dist/stream.js' } },
    }),
    leaning: open('leaning', { dependencies: { '@tpg-kit/closed': 'workspace:^' }, peerDependencies: { '@tpg-kit/nowhere': 'workspace:^' } }),
    maybe: open('maybe', { private: false }),
  });
  for (const ok of ['good', 'other', 'closed']) assert.deepEqual(of(ok), [], `${ok}: ${r.out}`);
  assert.deepEqual(
    of('bare').map((p) => p.match(/so its "(\w+)" must be/)?.[1]),
    ['files', 'homepage', 'repository', 'publishConfig'],
  );
  assert.match(
    of('helper').join('\n'),
    /"publishConfig" must be \{"access":"public","exports":\{"\.":"\.\/dist\/index\.js","\.\/rules":"\.\/dist\/deep\/rules\.js"\}\}/,
  );
  assert.deepEqual(
    of('leaning').map((p) => p.match(/depends on (\S+), which isn't/)?.[1]),
    ['@tpg-kit/closed', '@tpg-kit/nowhere'],
  );
  assert.match(of('maybe').join('\n'), /"private" is false, it must be true/);
  assert.equal(r.code, 1);
});

test("a public package's files are dist and the licences of others' code, and nothing else", (t) => {
  const licence = 'LICENSE-APACHE-2.0.txt';
  const files = { [licence]: 'Apache License\n', 'notes.txt': 'a note\n' };
  const { r, of } = check(t, {
    good: open('good', { packageFiles: ['dist', licence], files }),
    missing: open('missing', { packageFiles: ['dist', licence] }),
    more: open('more', { packageFiles: ['dist', licence, 'notes.txt'], files }),
    sources: open('sources', { packageFiles: ['dist', 'src'] }),
  });
  assert.deepEqual(of('good'), [], r.out);
  assert.match(of('missing').join('\n'), /its "files" names LICENSE-APACHE-2\.0\.txt, which doesn't exist/);
  assert.match(of('more').join('\n'), /its "files" must be \["dist","LICENSE-APACHE-2\.0\.txt"\]/);
  assert.match(of('sources').join('\n'), /its "files" must be \["dist"\]/);
});

test('only packages/ has public packages', (t) => {
  const tool = { name: '@tpg-kit/tool-x', exports: './src/tool.ts', scripts: { typecheck: 'tsc' } };
  const { r } = check(
    t,
    {},
    {
      'pnpm-workspace.yaml': 'packages:\n  - tools/*\n',
      'tools/x/package.json': JSON.stringify(tool),
      'tools/x/README.md': '# x\n',
      'tools/x/src/tool.ts': 'export {};\n',
    },
  );
  assert.match(r.out, /tools\/x\n {4}- "private" is missing, it must be true \(a public package, which only packages\/ has, leaves it out: D85\)/);
});
