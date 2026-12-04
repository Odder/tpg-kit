// node --test: tooling/scripts/privacy-sweep.mjs (`pnpm test:tooling`).
//
// Each test builds a throwaway git repo under the OS temp folder, with an untracked copy of this
// repo's sweep (and nothing else of this repo's: it needs no other file) and an allowlist, commits
// fixtures to it and runs the sweep there. Every run has TPG_OLD_REPO pointing at an empty
// folder, so nothing here can lean on the old repo (D77), and a temp repo has no private/ beside
// it. Long numbers are built from digits at run time, so nothing here holds a real id; runs whose
// output could echo one are checked for the planted values.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { assertNoLeak, copyFromRepo, git, hasStackTrace, repoRoot, runNode, tempDir, write } from './test-helpers.mjs';

const SWEEP = 'tooling/scripts/privacy-sweep.mjs';
const ALLOWLIST = 'tooling/privacy-allowlist.json';
const EMPTY = { numbers: [] };

/** An n-digit number (16-21 here), a different one for each k from 1 to 9. */
const num = (n, k = 1) => `${k}${'2345678901'.repeat(3)}`.slice(0, n);
const BSL = String.fromCharCode(92); // a backslash, for the escape fixtures
const hex4 = (c) => c.codePointAt(0).toString(16).padStart(4, '0');
const le = (s) => Buffer.from(s, 'utf16le');
const be = (s) => Buffer.from(s, 'utf16le').swap16();
const BOM_LE = Buffer.from([0xff, 0xfe]);
const BOM_BE = Buffer.from([0xfe, 0xff]);
const BOM_UTF8 = Buffer.from([0xef, 0xbb, 0xbf]);
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d, 0x49, 0x48, 0x44, 0x52]);
const u4 = (c) => `${BSL}u${hex4(c)}`;
const psJson = (s) => s.replace(/['&<>]/g, u4); // what PowerShell 5.1's ConvertTo-Json escapes

// A hex token (only [0-9a-f], 32 or more with the run) and a base64 token (letters and digits,
// both cases, as long base64 data has between its "+" and "/"), each starting and ending with a
// letter so that the run next to them stays a run of exactly the digits planted.
const HEX = 'a1b2c3d4e5f6a7b8c9d0e1fa';
const B64 = (() => {
  const s = Buffer.from('fixture bytes: not a name, not an id, only something to encode').toString('base64');
  const word = s.split(/[+/=]/).sort((a, b) => b.length - a.length)[0];
  return word.replace(/^[0-9]+|[0-9]+$/g, '');
})();

const HIT = /^ {2}(blob|tree|commit|tag) ([0-9a-f]{40,64}) (\(path withheld: [^)]*\)|[^:]*): (.*)$/;
const REF = /^ {2}ref ([0-9a-f]{40,64}) \(name withheld\): (\d+) long number\(s\)$/;
const REF_HOME = /^ {2}ref ([0-9a-f]{40,64}) \(name withheld\): a home folder path$/;
const COUNT = /(\d+) distinct long number\(s\)/;
const HOME_COUNT = /(\d+) home folder path\(s\), the name withheld: (.*)$/;

function parse(r) {
  const hits = [];
  const refs = [];
  for (const line of r.out.split(/\r?\n/)) {
    let m = line.match(HIT);
    if (m) {
      const c = m[4].match(COUNT);
      const h = m[4].match(HOME_COUNT);
      // places: "<line> <shape>" for each home folder path shown
      const places = h ? [...h[2].matchAll(/line (\d+) \(([^)]*)\)/g)].map((p) => `${p[1]} ${p[2]}`) : [];
      hits.push({ type: m[1], where: m[3], finding: m[4], numbers: c ? Number(c[1]) : 0, home: h ? Number(h[1]) : 0, places });
      continue;
    }
    m = line.match(REF);
    if (m) refs.push({ numbers: Number(m[2]) });
    else if (REF_HOME.test(line)) refs.push({ home: true });
  }
  const count = (re) => {
    const m = r.out.match(re);
    return m ? Number(m[1]) : undefined;
  };
  return {
    ...r,
    hits,
    refs,
    at: (where) => hits.filter((h) => h.where === where),
    where: () => hits.map((h) => h.where).sort(),
    utf16: count(/by their BOM or NUL pattern: (\d+)/),
    nul: count(/from bytes 0 and 1 and in \d+ UTF-16 regions?: (\d+)/),
    regions: count(/and in (\d+) UTF-16 region/),
    mixUps: count(/so also read with it undone: (\d+)/),
    escapes: count(/so also read decoded: (\d+)/),
    legacy: count(/Latin-1 and Windows-1252: (\d+) text/),
    binary: count(/ text, (\d+) binary/),
    changed: [...r.out.matchAll(/^allowed file changed: (.+)$/gm)].map((m) => m[1]),
  };
}

/**
 * A temp repo on branch main with the sweep in tooling/scripts (untracked) and an allowlist.
 * `sweep` runs it with TPG_OLD_REPO at an empty folder, `sweepWith` with the env given.
 */
function sweepRepo(t, allowlist = EMPTY) {
  const dir = tempDir(t, 'sweep');
  const noOldRepo = tempDir(t, 'no-old-repo');
  git(dir, ['init', '-q']);
  git(dir, ['symbolic-ref', 'HEAD', 'refs/heads/main']); // git 2.24 has no `init -b`
  write(dir, '.git/info/exclude', '/tooling/\n');
  copyFromRepo(dir, SWEEP);
  const run = (env, args) => parse(runNode(join(dir, SWEEP), args, { cwd: dir, env }));
  const repo = {
    dir,
    noOldRepo,
    write: (rel, content) => write(dir, rel, content),
    allowlist: (json) => write(dir, ALLOWLIST, typeof json === 'string' ? json : JSON.stringify(json, null, 2)),
    /** Stages the allowlist, which info/exclude otherwise keeps out. */
    stageAllowlist: () => git(dir, ['add', '-f', ALLOWLIST]),
    commit: (message = 'c') => {
      git(dir, ['add', '-A']);
      git(dir, ['commit', '-q', '--allow-empty', '-m', message]);
    },
    git: (args, input) => git(dir, args, input),
    sweep: (...args) => run({ TPG_OLD_REPO: noOldRepo }, args),
    sweepWith: (env, ...args) => run(env, args),
  };
  repo.allowlist(allowlist);
  return repo;
}

describe('a clean repo', () => {
  test('passes, --all and --range', (t) => {
    const r = sweepRepo(t);
    r.write('a.txt', 'x\n');
    r.commit();
    r.git(['checkout', '-q', '-b', 'b']);
    r.write('b.txt', 'y\n');
    r.commit();
    for (const args of [['--all'], ['--range', 'main..b']]) {
      const s = r.sweep(...args);
      assert.equal(s.code, 0, s.out);
      assert.match(s.out, /Nothing found\./);
    }
  });
});

describe('without any old repo or private/ (D77)', () => {
  test('every check runs, with TPG_OLD_REPO at an empty folder, at a missing path or unset, and a planted id fails it', (t) => {
    const r = sweepRepo(t, { ...EMPTY, numbersInPaths: [{ path: 'cfg/site.ts', max: 1, why: 'x' }] });
    r.write('a.txt', 'x\n');
    r.write('cfg/site.ts', `'${num(18, 1)}'\n`);
    r.stageAllowlist();
    r.commit();
    const envs = [{ TPG_OLD_REPO: r.noOldRepo }, { TPG_OLD_REPO: join(r.noOldRepo, 'nothing') }, { TPG_OLD_REPO: undefined }];
    for (const env of envs) {
      const s = r.sweepWith(env, '--all');
      assert.equal(s.code, 0, s.out);
      assert.doesNotMatch(s.out, /skipped/);
      assert.match(
        s.out,
        /Looked for home folder paths \(a Users, home or root folder; 0 allowed words for the name\) and for 17-20-digit numbers \(0 allowlisted, 1 file with a numbersInPaths allowance\), not for names \(D77\)\. Allowlist from the working tree\. Nothing found\./,
      );
    }
    // a planted id, a copy of the allowed file and allowlist growth, on a branch
    r.git(['checkout', '-q', '-b', 'leak']);
    r.write('b.txt', `user ${num(18, 2)}\n`);
    r.write('docs/site.ts', `'${num(18, 1)}'\n`);
    r.allowlist({ ...EMPTY, numbersInPaths: [{ path: 'cfg/site.ts', max: 2, why: 'x' }] });
    r.stageAllowlist();
    r.commit();
    for (const env of envs) {
      for (const args of [['--all'], ['--range', 'main..leak']]) {
        const s = r.sweepWith(env, ...args);
        assert.equal(s.code, 1, `${args}: ${s.out}`);
        assert.deepEqual(s.where(), ['b.txt', 'docs/site.ts'], `${args}: ${s.out}`);
        if (args[0] === '--range') assert.match(s.out, /\+ a numbersInPaths entry for cfg\/site\.ts: max raised from 1 to 2/);
      }
    }
  });
});

describe('long numbers (17-20 digits)', () => {
  test('caught on their own, quoted, in a URL path, in JSON, in a mention, and before a full stop, comma or bracket', (t) => {
    const r = sweepRepo(t);
    const cases = {
      'p01.txt': [`${num(18)}\n`, 1],
      'p02.txt': [`"${num(19, 2)}" '${num(17, 3)}'\n`, 2],
      'p03.txt': [`https://discord.com/channels/${num(18, 4)}/${num(19, 5)}\n`, 2],
      'p04.json': [`{"id":"${num(18, 6)}","n":${num(20, 7)}}\n`, 2],
      'p05.txt': [`${num(18, 8)}.\n`, 1],
      'p06.txt': [`${num(18, 9)}, ${num(17, 9)},\n`, 2],
      'p07.txt': [`(${num(17, 1)}) [${num(18, 2)}] {${num(19, 3)}}\n`, 3],
      'p08.txt': [`0.${num(17, 4)} ${num(18, 5)}\n`, 2], // a decimal and an id: in plain text both count, as main counts them
      'p09.txt': [`<@${num(18, 6)}> _${num(18, 7)}_ -${num(18, 8)}\n`, 3],
      'p10.txt': [`${num(18, 1)} ${num(18, 1)}\n`, 1], // distinct numbers are counted
      // the other shapes Discord writes an id in: mentions of a nickname, a channel, a role, an emoji
      'p11.txt': [`<@!${num(18, 2)}> <#${num(19, 3)}> <@&${num(18, 4)}>\n`, 3],
      'p12.txt': [`<:wave:${num(18, 5)}> <a:dance:${num(19, 6)}>\n`, 2],
      'p13.txt': [`https://cdn.discordapp.com/avatars/${num(18, 7)}/a_${HEX}.png?size=64\n`, 1],
      // (users is spliced in so that this file holds no home folder path: the URL is one too)
      'p14.txt': [`https://discord.com/${'users'}/${num(18, 8)}?id=${num(19, 9)}#${num(17, 1)}\n`, 3],
    };
    for (const [file, [content]] of Object.entries(cases)) r.write(file, content);
    r.commit();
    const s = r.sweep('--all');
    assert.equal(s.code, 1, s.out);
    for (const [file, [, numbers]] of Object.entries(cases)) {
      const h = s.at(file);
      assert.equal(h.length, 1, `${file}: ${s.out}`);
      assert.equal(h[0].numbers, numbers, `${file}: ${s.out}`);
    }
  });

  test('caught with a letter suffix or prefix: BigInt n, L, u64, px, uid, 0x, short or one-case words', (t) => {
    const r = sweepRepo(t);
    const cases = {
      'l01.ts': [`const id = ${num(18)}n;\n`, 1],
      'l02.ts': [`const ids = [${num(18, 2)}n, ${num(19, 3)}n];\n`, 2],
      'l03.java': [`long id = ${num(18, 4)}L;\n`, 1],
      'l04.rs': [`let id = ${num(19, 5)}u64;\n`, 1],
      'l05.css': [`width: ${num(17, 6)}px;\n`, 1],
      'l06.txt': [`uid${num(18, 7)}\n`, 1],
      'l07.txt': [`0x${num(20, 8)}\n`, 1],
      'l08.txt': [`${num(18, 9)}abc ${num(17, 1)}e5\n`, 2], // all hex letters, but far too short for hex
      'l09.txt': [`userId${num(18, 2)} SteamID${num(17, 3)}\n`, 2], // both cases, but no base64
      'l10.txt': [`x.${num(18, 4)} cfg.${num(19, 5)}.json\n`, 2], // a "." with no digit before it isn't a decimal
      'l11.txt': [`g1h2i3j4k5${num(17, 6)} G1H2I3J4K5${num(18, 7)}\n`, 2], // long and mixed with digits, but one case only
    };
    for (const [file, [content]] of Object.entries(cases)) r.write(file, content);
    r.commit();
    const s = r.sweep('--all');
    for (const [file, [, numbers]] of Object.entries(cases)) {
      const h = s.at(file);
      assert.equal(h.length, 1, `${file}: ${s.out}`);
      assert.equal(h[0].numbers, numbers, `${file}: ${s.out}`);
    }
  });

  test('not a run inside a real hex or base64 token, at its start, middle or end', (t) => {
    assert.ok(B64.length >= 24 && /^[A-Za-z].*[A-Za-z]$/.test(B64), 'the base64 fixture must be a long word with a letter at each end');
    const r = sweepRepo(t);
    const sha = `ab${num(18, 2)}cdef`.padEnd(40, '9e');
    const cases = {
      'n03.txt': `${sha}\n`, // a SHA-1 with a run inside
      'n04.txt': `${HEX}${num(18, 3)}\n`, // a hex token that ends in the run
      'n05.txt': `${num(19, 4)}${HEX}\n`, // ... starts with it
      'n06.txt': `${B64}${num(18, 5)}\n`, // a base64 token that ends in the run
      'n07.txt': `${B64}${num(17, 6)}==\n`, // ... with its padding
      'n08.txt': `${num(20, 7)}${B64}\n`, // ... starts with it
      'n09.txt': `${B64}${num(19, 8)}${B64}\n`, // ... has it in the middle
      'n10.txt': `${num(16)} ${num(21)}\n`, // too short, too long
    };
    for (const [file, content] of Object.entries(cases)) r.write(file, content);
    r.write('control.txt', `${num(18, 3)}\n`);
    r.commit();
    const s = r.sweep('--all');
    for (const file of Object.keys(cases)) assert.equal(s.at(file).length, 0, `${file}: ${s.out}`);
    assert.equal(s.at('control.txt').length, 1, s.out); // the passing cases aren't passing because nothing is checked
    assert.equal(s.hits.length, 1, s.out);
  });

  test('in plain text a run after any "." counts, as main counts it: members.0.<id>, roles.<id>.name, v2.<id>, a decimal', (t) => {
    const r = sweepRepo(t);
    const cases = {
      'm01.txt': [`members.0.${num(18, 1)}\nroles.${num(18, 1)}.name\n`, 1],
      'm02.json': [`{"paths":["guilds.0.${num(19, 2)}","guilds.${num(19, 2)}.icon"]}\n`, 1],
      'm03.txt': [`servers.0.${num(18, 3)}\n`, 1],
      'm04.txt': [`v2.${num(18, 4)}.json\n`, 1],
      'm05.txt': [`0.${num(17, 5)}\n`, 1], // a decimal: main's sweep counts it too
      'm06.txt': [`x = 12.${num(18, 6)};\n`, 1],
      'm07.txt': [`0.${num(18, 7)} and ${num(18, 7)}\n`, 1], // the same digits as a fraction and as an id
      'm08.txt': [`${num(18, 8)} ${num(18, 8).slice(1)}\n`, 2], // two ids, one the other without its first digit
    };
    for (const [file, [content]] of Object.entries(cases)) r.write(file, content);
    r.commit();
    const s = r.sweep('--all');
    for (const [file, [, numbers]] of Object.entries(cases)) {
      assert.equal(s.at(file).length, 1, `${file}: ${s.out}`);
      assert.equal(s.at(file)[0].numbers, numbers, `${file}: ${s.out}`);
    }
  });
});

describe('long numbers: the hex and base64 thresholds, at their edges', () => {
  test('HEX_MIN is 32, BASE64_MIX is 6', (t) => {
    const id = num(18, 2);
    const cases = {
      't01.txt': [`a1b2c3d4e5f6a${id}f\n`, 0], // all hex, 32 long: hex
      't02.txt': [`a1b2c3d4e5f6${id}f\n`, 1], // 31: too short for hex
      't03.txt': [`aB1cD2e${id}\n`, 0], // 6 changes outside the run, both cases: base64
      't04.txt': [`aB1cDe${id}\n`, 1], // 5 changes: not base64
    };
    const r = sweepRepo(t);
    for (const [file, [content]] of Object.entries(cases)) r.write(file, content);
    r.commit();
    const s = r.sweep('--all');
    for (const [file, [, numbers]] of Object.entries(cases)) {
      assert.equal(s.at(file).length, numbers, `${file}: ${s.out}`);
    }
  });
});

describe('encodings and binaries: every reading adds to the UTF-8 one', () => {
  test('UTF-16 (BOM or NUL pattern), non-UTF-8 text, binary blobs and escaped digits', (t) => {
    const id = (k, n = 18) => num(n, k);
    const bytes = (...parts) => Buffer.concat(parts.map((p) => (typeof p === 'string' ? Buffer.from(p) : Buffer.from(p))));
    const cp1252 = Buffer.from(`x caf\u00e9 ${id(5)}\r\n`, 'latin1');
    assert.throws(() => new TextDecoder('utf-8', { fatal: true }).decode(cp1252), 'the Windows-1252 fixture must not be valid UTF-8');
    // UTF-16 with a BOM in mostly non-Latin text, so that the NUL pattern isn't there. (Its ASCII
    // has NUL bytes, so the whole-blob readings see it too.)
    const wide = '\u4e2d'.repeat(60);
    const files = {
      // what PowerShell 5.1's Out-File writes by default: a UTF-16LE BOM, UTF-16LE, CRLF
      'e01.txt': bytes(BOM_LE, le(`${id(1)}\r\n`)),
      'e02.txt': bytes(BOM_LE, le(`x ${id(2)} x\r\n`)),
      'e03.txt': bytes(BOM_BE, be(`x ${id(3)} x\n`)),
      'e04.txt': le(`x ${id(4)} x\r\n`), // no BOM: the NUL pattern
      'e05.txt': cp1252,
      'e06.png': bytes(PNG, ' x ', [0, 0, 0xff], id(6, 19)),
      'e07.dat': bytes([1, 0, 0, 0, 7, 9, 0xff, 0x80, 3, 4, 5, 6], `;${id(7)};`, [0, 2]),
      'e08.png': Buffer.from(`${id(8)}\n`), // a binary extension, but plain text
      'e09.txt': bytes(BOM_LE, le(`${wide} ${id(9)} ${wide}\r\n`)), // a UTF-16LE BOM, no NUL pattern
      'e10.txt': bytes(BOM_BE, be(`${wide} ${id(1, 19)} ${wide}\n`)), // a UTF-16BE BOM, no NUL pattern
      // the readings add up: what UTF-8 sees is never lost to another reading
      'u01.txt': bytes(BOM_LE, `x ${id(2, 19)}\n`), // a UTF-16 BOM on UTF-8 text
      'u02.txt': bytes(BOM_LE, le('x\r\n'), `${id(3, 19)}\n`), // Out-File, then a Git Bash >> line
      'u03.txt': bytes('x caf\u00e9', [0], ` ${id(4, 19)}\n`), // UTF-8 text with one NUL byte
      'u04.bin': bytes(PNG, [0xe9], id(5, 19), [0]), // Latin-1 reads 0xE9 as a letter next to it
      'u05.png': bytes(PNG, ` caf\u00e9 ${id(6, 19)} `, [0]), // UTF-8 text inside a binary
      // numbers in binary blobs (a NUL doesn't turn them off)
      'b01.json': bytes(`{"id":"${id(6)}"}`, [0]),
      'b02.pdf': bytes('%PDF-1.4\n%', [0xe2, 0xe3, 0xcf, 0xd3], `\n1 0 obj\n<< /Author (${id(7, 19)}) >>\nendobj\n`, [0, 0x8f, 0]),
      'b03.bin': bytes([0, 0, 1, 0, 0xfe], id(8), [0, 0, 0]),
      // UTF-16 that doesn't start the blob, or is only a small part of it (NUL bytes: every alignment)
      'w01.txt': bytes('x y\n', le(`x ${id(9, 17)}\r\n`)), // PowerShell 5.1 >> on a UTF-8 file
      'w02.txt': bytes('xy\n', le(`${id(1, 20)}\r\n`)), // ... after an odd number of bytes
      'w03.txt': bytes('x\n', BOM_LE, le(`${id(2, 20)}\r\n`)), // UTF-8, then a BOM and UTF-16LE
      'w04.bin': bytes(PNG, [1, 2, 3], le(id(3, 20)), [0, 0], PNG), // a UTF-16LE string in a binary (EXIF-like)
      'w05.txt': le(`${wide} ${id(4, 20)} ${wide}\r\n`), // no BOM, mostly non-Latin text
      // the id right at the start of the UTF-16, so that exactly one alignment reads all of it
      'k01.dat': le(`${id(5, 20)} x`), // UTF-16LE from byte 0
      'k02.dat': bytes([0x41], le(`${id(6, 20)} x`)), // UTF-16LE from byte 1
      'k03.dat': be(`${id(7, 20)} x`), // UTF-16BE from byte 0
      'k04.dat': bytes([0x41], be(`${id(8, 20)} x`)), // UTF-16BE from byte 1
      // not valid UTF-8 (0x8A, a letter in Windows-1252) with an id after it
      'k05.txt': bytes([0x8a], ` ${id(9, 20)} \n`),
      // every digit escaped: JSON/JS \uXXXX and \u{X}, HTML/XML &#NNN; and &#xHH;
      'x01.json': `{"id":"${[...id(1, 17)].map(u4).join('')}"}\n`,
      'x02.json': `{"id":"${u4("'")}${id(2, 17)}${u4("'")}"}\n`, // an escape that ends in digits, glued to the id
      'x03.html': `<p>${[...id(3, 17)].map((c) => `&#${c.codePointAt(0)};`).join('')}</p>\n`,
      'x04.xml': `<p>${[...id(4, 17)].map((c) => `&#x${c.codePointAt(0).toString(16)};`).join('')}</p>\n`,
      'x05.js': `const p = '${[...id(5, 17)].map((c) => `${BSL}u{${c.codePointAt(0).toString(16)}}`).join('')}';\n`,
    };
    const clean = {
      'c01.txt': bytes(BOM_LE, le('x\r\n')),
      'c02.bin': bytes([0, 0, 1, 0, 0xfe, 0x31, 0x32, 0, 0xff]),
      'c03.json': `{"a":"${BSL}u0041${BSL}u0042"}\n`, // escapes, but no number in them
    };
    const r = sweepRepo(t);
    for (const [file, content] of Object.entries({ ...files, ...clean })) r.write(file, content);
    r.commit();
    const s = r.sweep('--all');
    assert.equal(s.code, 1, s.out);
    for (const file of Object.keys(files)) {
      const h = s.at(file);
      assert.equal(h.length, 1, `${file}: ${s.out}`);
      assert.equal(h[0].numbers, 1, `${file}: ${s.out}`);
    }
    for (const file of Object.keys(clean)) assert.equal(s.at(file).length, 0, `${file}: ${s.out}`);
    const buffers = Object.values({ ...files, ...clean }).map((b) => Buffer.from(b));
    assert.equal(s.nul, buffers.filter((b) => b.includes(0)).length, s.out); // every blob with a NUL byte
    assert.equal(s.escapes, 6, s.out); // x01-x05, c03
    assert.equal(s.legacy, 2, s.out); // e05, k05
    assert.equal(s.utf16, 16, s.out); // by BOM: e01-e03, e09, e10, u01, u02, c01; by NUL pattern: e04, w01-w03, k01-k04
    assert.equal(s.binary, 11, s.out); // e06, e07, u03-u05, b01-b03, w04, w05, c02 (e08 is text)
  });
});

describe('UTF-16 that only one reading sees', () => {
  test('an id in BOM-less UTF-16BE, and UTF-16 after 12 KB of UTF-8', (t) => {
    const big = 'x y\n'.repeat(3000); // past the 8 KB that a NUL-pattern guess looks at
    const files = {
      'v01.dat': be(`x ${num(18)} x`),
      'v02.txt': Buffer.concat([Buffer.from(big), le(`${num(19, 2)}\r\n`)]), // PowerShell 5.1 >> on a long UTF-8 file
      'v03.txt': Buffer.concat([Buffer.from(`${big}y`), le(`x ${num(18, 3)}\r\n`)]), // ... after an odd number of bytes
    };
    const r = sweepRepo(t);
    for (const [file, content] of Object.entries(files)) r.write(file, content);
    r.commit();
    const s = r.sweep('--all');
    assertNoLeak(assert, s.out, [num(18), num(19, 2), num(18, 3)]);
    assert.deepEqual(s.where(), Object.keys(files).sort(), s.out);
    for (const file of Object.keys(files)) assert.equal(s.at(file)[0].numbers, 1, `${file}: ${s.out}`);
  });
});

describe('readings that round 2 got wrong', () => {
  const ch = (cp) => String.fromCodePoint(cp);

  test('an id starting UTF-16 text after bytes that pair into a letter; ids that stand alone only once their escapes are decoded', (t) => {
    const id = (k, n = 18) => num(n, k);
    const files = {
      // PowerShell 5.1 `"<id> scored 3" >> log.txt` onto LF UTF-8 files; their last bytes pair up
      // into a letter (U+0A2E, U+0A73, U+0A0A) right before the id in the aligned reading
      'p01.txt': Buffer.concat([Buffer.from('Results for today.\n'), le(`${id(1)} scored 3\r\n`)]),
      'p02.txt': Buffer.concat([Buffer.from('Results\n'), le(`${id(2)} scored 3\r\n`)]),
      'p03.txt': Buffer.concat([Buffer.from('Results\n\n'), le(`${id(3)} scored 3\r\n`)]),
      'p04.png': Buffer.concat([PNG, Buffer.from([0x4e]), le(id(4)), Buffer.from([0, 0])]), // U+4E31, a CJK letter
      // PowerShell 5.1 `ConvertTo-Json | Out-File`: UTF-16LE, with ' & < > written as escapes. An
      // escape ends in digits ('), so undecoded the id runs on into it: 22 digits, no id
      'j01.json': Buffer.concat([BOM_LE, le(`{\r\n    "n":  "${psJson(`'${id(5)}'`)}"\r\n}\r\n`)]),
      'j02.json': Buffer.concat([BOM_LE, le(`{"n":"${psJson(`a&${id(6)}`)}"}\r\n`)]),
      'j03.json': Buffer.concat([BOM_LE, le(`{"n":"${psJson(`<b>'${id(7)}'</b>`)}"}\r\n`)]),
      'j04.json': `${JSON.stringify({ inner: `{"n":"${u4("'")}${id(8)}${u4("'")}"}` })}\n`, // JSON inside JSON: the backslashes doubled
      'j05.txt': `${[...id(9)].map((c) => `${BSL}u{${c.codePointAt(0).toString(16)}}`).join('')}\n`, // braced, every digit
      'j06.js': `const n = "${BSL}x20${id(1, 19)}";\n`, // \x20 glued: 21 digits undecoded
      'j07.html': `<p>${[...id(2, 19)].map((c) => `&amp;#${c.codePointAt(0)};`).join('')}</p>\n`,
      'j08.json': `{"n":"${BSL}u005cu0027${id(3, 19)}"}\n`, // an escaped backslash: two rounds
      'j09.json': `${JSON.stringify({ inner: `{"id":"${[...id(4, 19)].map(u4).join('')}"}` })}\n`, // every digit, backslashes doubled
    };
    // a decimal that a reading from the wrong byte cuts down to ".<digits>"
    const DEC = `0.${num(18)}`;
    const clean = {
      'c01.csv': Buffer.concat([BOM_LE, le(`${DEC},1\r\n`)]),
      'c02.txt': le(`x ${ch(0x2192)}${DEC}\n`),
      'c03.txt': le(`a,${DEC}\n`),
    };
    const r = sweepRepo(t);
    for (const [file, content] of Object.entries({ ...files, ...clean })) r.write(file, content);
    r.commit();
    const s = r.sweep('--all');
    assertNoLeak(assert, s.out, [num(18), ...[1, 2, 3, 4, 5, 6, 7, 8, 9].map((k) => id(k))]);
    for (const file of Object.keys(files)) {
      const h = s.at(file);
      assert.equal(h.length, 1, `${file}: ${s.out}`);
      assert.equal(h[0].numbers, 1, `${file}: ${s.out}`);
    }
    for (const file of Object.keys(clean)) assert.equal(s.at(file).length, 0, `${file}: ${s.out}`);
  });

  test('UTF-16: a decimal is let through only where every UTF-16 reading has it after a "."; an id after a "." is caught', (t) => {
    const id = (k) => num(18, k);
    const caught = {
      'n04.txt': Buffer.concat([BOM_LE, le(`export.${id(1)}.json\r\n`)]), // a "." that isn't a decimal point
      'n05.txt': Buffer.concat([Buffer.from('total 7\n'), le(`${id(2)}\r\n`)]), // PowerShell >> of an id after a digit
      'n06.txt': Buffer.concat([Buffer.from('ids.\n'), le(`${id(3)}\r\n`)]), // ... after a "."
      'n07.txt': Buffer.concat([BOM_LE, le(`members.0.${id(4)}\r\nv2.${id(4)}\r\n`)]), // a "." or a letter before the digits
      'n08.txt': le(`0.${id(5)} and ${id(5)}\r\n`), // a decimal's digits that also stand on their own
      'n09.txt': Buffer.concat([Buffer.from(`id ${id(6)}\n`), le(`0.${id(6)}\r\n`)]), // ... in the plain text beside it
      'd01.txt': le(`0.${id(7)} x.${id(8)}\n`), // the decimal is let through, the dotted id isn't
    };
    const clean = {
      'c01.txt': le(`0.${id(1)},1\r\n`), // no BOM, the decimal at the very start
      'c02.csv': Buffer.concat([BOM_LE, le(`0.${id(2)},1\r\n12.${id(3)}\r\n`)]),
      'c03.txt': Buffer.concat([Buffer.from('values.\n'), le(`0.${id(4)}\r\n`)]), // PowerShell >> of a decimal
      'c04.txt': le(`x ${ch(0x2192)}0.${id(5)}\n`), // after a character above U+00FF
    };
    const r = sweepRepo(t);
    for (const [file, content] of Object.entries({ ...caught, ...clean })) r.write(file, content);
    r.commit();
    const s = r.sweep('--all');
    for (const file of Object.keys(caught)) {
      assert.equal(s.at(file).length, 1, `${file}: ${s.out}`);
      assert.equal(s.at(file)[0].numbers, 1, `${file}: ${s.out}`);
    }
    for (const file of Object.keys(clean)) assert.equal(s.at(file).length, 0, `${file}: ${s.out}`);
  });

  test('UTF-16LE: v2.<id> is let through where its v starts the UTF-16 text or follows a character above U+00FF (D33 variant D); elsewhere it is caught', (t) => {
    // A known limit, pinned so that a change to it shows: the reading from the other byte loses
    // the "v", so the run passes for a decimal's fraction (the sweep's header, "Long numbers" and
    // Known limits). If the sweep ever catches one of these, move it to `caught`.
    const letThrough = {
      'd01.txt': Buffer.concat([BOM_LE, le(`v2.${num(18, 1)}\r\n`)]), // after a BOM (Out-File)
      'd02.txt': le(`v2.${num(18, 2)}\r\n`), // at the start of a file with no BOM
      'd03.txt': Buffer.concat([Buffer.from('log\n'), le(`v2.${num(18, 3)}\r\n`)]), // at the start of a PowerShell >> append
      'd04.txt': Buffer.concat([Buffer.from('log:\n'), le(`v2.${num(18, 4)}\r\n`)]), // ... after an odd number of bytes
      'd05.txt': Buffer.concat([BOM_LE, le(`x ${ch(0x2192)}v2.${num(18, 5)}\r\n`)]), // after a character above U+00FF
    };
    const caught = {
      'v01.txt': Buffer.concat([BOM_LE, le(`x\r\nv2.${num(18, 6)}\r\n`)]), // on line 2
      'v02.txt': Buffer.concat([Buffer.from('log\n'), le(`x\r\nv2.${num(18, 7)}\r\n`)]), // on the append's line 2
      'v03.txt': Buffer.concat([BOM_LE, le(`see v2.${num(18, 8)}\r\n`)]), // after an ASCII character
      'v04.txt': Buffer.concat([BOM_LE, le(`ver2.${num(18, 9)}\r\n`)]), // a longer word at the start: only its first letter is lost
      'v05.txt': Buffer.concat([BOM_LE, le(`members.0.${num(19, 1)}\r\n`)]), // a "." before the digits, at the start
    };
    const r = sweepRepo(t);
    for (const [file, content] of Object.entries({ ...letThrough, ...caught })) r.write(file, content);
    r.commit();
    const s = r.sweep('--all');
    for (const file of Object.keys(caught)) {
      assert.equal(s.at(file).length, 1, `${file}: ${s.out}`);
      assert.equal(s.at(file)[0].numbers, 1, `${file}: ${s.out}`);
    }
    for (const file of Object.keys(letThrough)) assert.equal(s.at(file).length, 0, `${file}: ${s.out}`);
  });
});

describe('UTF-16 next to other bytes', () => {
  const sweepAll = (t, files, clean) => {
    const r = sweepRepo(t);
    for (const [file, content] of Object.entries({ ...files, ...clean })) r.write(file, content);
    r.commit();
    const s = r.sweep('--all');
    const show = s.out.slice(0, 3000);
    assert.deepEqual(
      Object.keys(files).filter((f) => s.at(f)[0]?.numbers !== 1),
      [],
      `missed or miscounted: ${show}`,
    );
    assert.deepEqual(
      Object.keys(clean).filter((f) => s.at(f).length),
      [],
      `controls hit: ${show}`,
    );
    return s;
  };

  test('PowerShell 5.1 >> of an id onto LF, CRLF and no-newline files, after each of the 95 printable characters', (t) => {
    const id = num(18, 7);
    const files = {};
    const clean = {};
    for (let c = 0x20; c <= 0x7e; c++) {
      const last = String.fromCharCode(c);
      for (const [kind, body] of [
        ['lf', `first line\nabc${last}\n`],
        ['crlf', `first line\r\nabc${last}\r\n`],
        ['nonl', `first line\nabc${last}`],
      ]) {
        const file = `${kind}/${c.toString(16)}.txt`;
        files[file] = Buffer.concat([Buffer.from(body), le(`${id}\r\n`)]);
        clean[`control/${file}`] = Buffer.from(body);
      }
    }
    sweepAll(t, files, clean);
  });

  test('mid-line, blank lines, a UTF-8 BOM, several appends, a UTF-8 tail, and binaries after bytes that read as CJK, Hangul or Gurmukhi', (t) => {
    const ids = [num(17, 1), num(18, 2), num(19, 3), num(20, 4)]; // every length an id has
    const pairs = { cjk: [0x2d, 0x4e], hangul: [0x00, 0xac], gurmukhi: [0x2e, 0x0a] };
    const files = {};
    const clean = {};
    ids.forEach((n, k) => {
      const line = le(`${n}\r\n`);
      // what `>>` and Add-Content -Encoding Unicode both write onto an existing file: UTF-16LE, no BOM
      files[`mid/${k}-a.txt`] = Buffer.concat([Buffer.from('abc.\n'), le(`Player: ${n} scored 3\r\n`)]);
      files[`mid/${k}-b.txt`] = Buffer.concat([Buffer.from('abc '), line]);
      files[`blank/${k}-lf.txt`] = Buffer.concat([Buffer.from('first line\n\n'), line]);
      files[`blank/${k}-crlf.txt`] = Buffer.concat([Buffer.from('first line\r\n\r\n'), line]);
      files[`bom/${k}-lf.txt`] = Buffer.concat([BOM_UTF8, Buffer.from('abc.\n'), line]);
      files[`bom/${k}-nonl.txt`] = Buffer.concat([BOM_UTF8, Buffer.from('abc'), line]);
      files[`bom/${k}-empty.txt`] = Buffer.concat([BOM_LE, line]); // `>>` onto an empty file writes a BOM
      files[`several/${k}-a.txt`] = Buffer.concat([Buffer.from('abc.\n'), le('header\r\n'), line, le('footer\r\n')]);
      files[`several/${k}-b.txt`] = Buffer.concat([Buffer.from('abc.\n'), line, line, le('x\r\n')]);
      // Out-File -NoNewline, then UTF-8 appended by another tool: the seam after the id
      files[`tail/${k}.txt`] = Buffer.concat([Buffer.from('abc.\n'), le(n), Buffer.from('xyz\n')]);
      for (const [pair, bytes] of Object.entries(pairs)) {
        for (const odd of [0, 1]) {
          const lead = Buffer.concat([PNG, Buffer.alloc(odd, 0x7f), Buffer.from([0x13, 0x37, ...bytes])]);
          files[`bin/${k}-${pair}-${odd}-le.png`] = Buffer.concat([lead, le(n), Buffer.from([0, 0, 0xde, 0xad, 0xbe, 0xef])]);
          files[`bin/${k}-${pair}-${odd}-be.bin`] = Buffer.concat([lead, be(n), Buffer.from([0, 0, 0xde, 0xad, 0xbe, 0xef])]);
          if (k === 0) clean[`control/${pair}-${odd}.png`] = Buffer.concat([lead, Buffer.from([0, 0, 0xde, 0xad, 0xbe, 0xef])]);
        }
      }
      // a letter up to U+00FF right before the id, and right after it
      files[`bin/${k}-latin-letter.dat`] = Buffer.concat([PNG, le(`A${n}`), Buffer.from([0, 0])]);
      files[`bin/${k}-latin-letter-after.dat`] = Buffer.concat([PNG, le(`${n}A`), Buffer.from([0, 0])]);
    });
    for (const body of ['abc.\n', 'abc ', 'first line\n\n', 'first line\r\n\r\n'])
      clean[`control/${body.length}-${body.trim()}.txt`] = Buffer.concat([Buffer.from(body), le('header\r\nx\r\n')]);
    sweepAll(t, files, clean);
  });

  test('the seam rule: a letter above U+00FF before a decimal may be a seam only in the UTF-16 readings of a blob with a NUL byte', (t) => {
    const han = String.fromCodePoint(0x4e2d); // a CJK letter
    const id = num(18, 3);
    const r = sweepRepo(t);
    r.write('s01.txt', `x ${han}0.${id}\n`); // UTF-8: plain text counts a decimal, as main does
    r.write('s02.txt', le(`x ${han}0.${id}\r\n`)); // UTF-16 with NUL bytes: the letter may be a seam, so it's a decimal
    r.write('s03.txt', Buffer.concat([BOM_LE, le(`x ${han}0.${id}\r\n`)])); // ... with a BOM too
    r.write('s04.txt', le(`x a0.${id}\r\n`)); // a letter up to U+00FF is no seam: an id after a ".", caught
    r.write('s05.txt', Buffer.concat([BOM_LE, le(`x \u00e90.${id}\r\n`)])); // ... é too
    r.commit();
    const s = r.sweep('--all');
    assert.deepEqual(s.where(), ['s01.txt', 's04.txt', 's05.txt'], s.out);
  });

  test('regions: the runs between U+0000 units that hold a unit up to U+00FF, at each parity and byte order', (t) => {
    const r = sweepRepo(t);
    // LE from byte 0: "ab\r\n" and "cd\r\n"; BE from byte 1: "b\r\n" and "d\r\n"; the other two: none
    r.write('r01.bin', Buffer.concat([le('ab\r\n'), Buffer.alloc(4), le('cd\r\n')]));
    // units from U+0080 to U+00FF count too: LE from byte 0, and BE from byte 1 (its one unit)
    r.write('r02.bin', le(String.fromCharCode(0xe9, 0xe9)));
    r.commit();
    const s = r.sweep('--all');
    assert.equal(s.nul, 2, s.out);
    assert.equal(s.regions, 6, s.out);
  });
});

describe("PowerShell 5.1's code page mix-ups", () => {
  // What Windows decodes bytes 0x80-0xFF to ([Text.Encoding]::GetEncoding(1252, 437 or 850) in
  // PowerShell 5.1), kept apart from the sweep's own copy. (Node's TextDecoder('windows-1252')
  // decodes 0x80-0x9F as Latin-1 does, so it's no stand-in for Windows.)
  const decoder = (hex) => {
    const cps = hex
      .trim()
      .split(/\s+/)
      .map((h) => Number.parseInt(h, 16));
    return (buf) => [...buf].map((b) => String.fromCharCode(b < 0x80 ? b : cps[b - 0x80])).join('');
  };
  const cp437 = decoder(`
    c7 fc e9 e2 e4 e0 e5 e7 ea eb e8 ef ee ec c4 c5 c9 e6 c6 f4 f6 f2 fb f9 ff d6 dc a2 a3 a5 20a7 192
    e1 ed f3 fa f1 d1 aa ba bf 2310 ac bd bc a1 ab bb 2591 2592 2593 2502 2524 2561 2562 2556 2555 2563 2551 2557 255d 255c 255b 2510
    2514 2534 252c 251c 2500 253c 255e 255f 255a 2554 2569 2566 2560 2550 256c 2567 2568 2564 2565 2559 2558 2552 2553 256b 256a 2518 250c 2588 2584 258c 2590 2580
    3b1 df 393 3c0 3a3 3c3 b5 3c4 3a6 398 3a9 3b4 221e 3c6 3b5 2229 2261 b1 2265 2264 2320 2321 f7 2248 b0 2219 b7 221a 207f b2 25a0 a0`);
  const cp850 = decoder(`
    c7 fc e9 e2 e4 e0 e5 e7 ea eb e8 ef ee ec c4 c5 c9 e6 c6 f4 f6 f2 fb f9 ff d6 dc f8 a3 d8 d7 192
    e1 ed f3 fa f1 d1 aa ba bf ae ac bd bc a1 ab bb 2591 2592 2593 2502 2524 c1 c2 c0 a9 2563 2551 2557 255d a2 a5 2510
    2514 2534 252c 251c 2500 253c e3 c3 255a 2554 2569 2566 2560 2550 256c a4 f0 d0 ca cb c8 131 cd ce cf 2518 250c 2588 2584 a6 cc 2580
    d3 df d4 d2 f5 d5 b5 fe de da db d9 fd dd af b4 ad b1 2017 be b6 a7 f7 b8 b0 a8 b7 b9 b3 b2 25a0 a0`);
  const cp1252 = decoder(`
    20ac 81 201a 192 201e 2026 2020 2021 2c6 2030 160 2039 152 8d 17d 8f 90 2018 2019 201c 201d 2022 2013 2014 2dc 2122 161 203a 153 9d 17e 178
    ${Array.from({ length: 0x60 }, (_, i) => (0xa0 + i).toString(16)).join(' ')}`);
  // Words, not names: between them their UTF-8 uses lead and continuation bytes from all over 0x80-0xFF
  const WORDS = [
    'caf\u00e9',
    'na\u00efve',
    'jalape\u00f1o',
    'sm\u00f6rg\u00e5sbord',
    'cr\u00e8me br\u00fbl\u00e9e',
    'Stra\u00dfe',
    '\u00feing \u00f0\u00e6t',
    '\u017elu\u0165ou\u010dk\u00fd k\u016f\u0148',
    '\u017ad\u017ab\u0142o',
    '\u0131l\u0131k \u015feker',
    '\u043f\u0440\u0438\u0432\u0435\u0442',
    '\u03ba\u03b1\u03bb\u03b7\u03bc\u03ad\u03c1\u03b1',
    '\u65e5\u672c\u8a9e',
    '\u3053\u3093\u306b\u3061\u306f',
    '\ud55c\uad6d\uc5b4',
    '\u0645\u0631\u062d\u0628\u0627',
  ];

  test('Get-Content | Set-Content or Out-File, ConvertFrom-Json | ConvertTo-Json, and git or node output > or >> a file; an undo gives back the exact letter', (t) => {
    const id = num(18, 4);
    const files = {};
    WORDS.forEach((w, k) => {
      const line = Buffer.from(`player: ${w} ${id}\r\n`);
      files[`gc-sc-utf8/${k}.txt`] = Buffer.concat([BOM_UTF8, Buffer.from(cp1252(line))]);
      files[`gc-outfile/${k}.txt`] = Buffer.concat([BOM_LE, le(cp1252(line))]);
      files[`json/${k}.json`] = Buffer.concat([BOM_LE, le(`{\r\n    "player":  "${psJson(cp1252(Buffer.from(w)))}",\r\n    "id":  "${id}"\r\n}\r\n`)]);
      files[`native-437/${k}.txt`] = Buffer.concat([BOM_LE, le(cp437(line))]);
      files[`native-850/${k}.txt`] = Buffer.concat([BOM_LE, le(cp850(line))]);
      files[`native-437-append/${k}.txt`] = Buffer.concat([Buffer.from('log:\n'), le(cp437(line))]); // only a region reading undoes this one
    });
    // An undone mix-up gives back the exact letter, which only shows where the letter changes what's
    // found: a UTF-16 decimal after a CJK letter (a possible seam) is let through, one after a letter
    // up to U+00FF isn't. Mixed up, each CJK letter below ends in two characters up to U+00FF, a
    // letter last (U+4E35 as "ä¸µ" in Windows-1252, U+4000 as "ΣÇÇ" in 437, U+4E00 as "õ©Ç" in 850),
    // so that no reading from the other byte pairs them into anything else: each decimal is let
    // through only if its undone reading has the CJK letter back, byte for byte.
    const decimal = (cp) => Buffer.from(`x ${String.fromCodePoint(cp)}0.${num(18, 5)}\r\n`);
    const letThrough = {
      'decode/1252.txt': Buffer.concat([BOM_LE, le(cp1252(decimal(0x4e35)))]),
      'decode/437.txt': Buffer.concat([BOM_LE, le(cp437(decimal(0x4000)))]),
      'decode/850.txt': Buffer.concat([BOM_LE, le(cp850(decimal(0x4e00)))]),
      'decode/437-append.txt': Buffer.concat([Buffer.from('log:\n'), le(cp437(decimal(0x4000)))]),
    };
    // controls: the letter each mix-up leaves before the "0", really there, and nothing to undo
    const caught = {
      'decode/b5.txt': Buffer.concat([BOM_LE, le(`x \u00b50.${num(18, 5)}\r\n`)]),
      'decode/c7.txt': Buffer.concat([BOM_LE, le(`x \u00c70.${num(18, 5)}\r\n`)]),
    };
    const r = sweepRepo(t);
    for (const [file, content] of Object.entries({ ...files, ...letThrough, ...caught })) r.write(file, content);
    r.write('k01.md', 'caf\u00e9 \u251c\u2500\u2500 src\n\u2502   \u2514\u2500\u2500 na\u00efve.ts \u2192 30 \u00b0C\n');
    r.commit();
    r.git(['commit', '-q', '--allow-empty', '-m', `note: ${cp1252(Buffer.from(WORDS[1]))} ${id}`]); // a commit message too
    const s = r.sweep('--all');
    const show = s.out.slice(0, 3000);
    assert.deepEqual(
      Object.keys({ ...files, ...caught }).filter((f) => s.at(f)[0]?.numbers !== 1),
      [],
      `missed: ${show}`,
    );
    assert.deepEqual(
      Object.keys(letThrough).filter((f) => s.at(f).length),
      [],
      `a decimal its undone reading should let through was caught: ${show}`,
    );
    assert.equal(s.at('k01.md').length, 0, show); // real é, ├ and the like on their own: no mix-up to undo
    // one blob each (code pages 437 and 850 agree on some words), the decode/ ones too, and none
    // for k01 or the controls
    assert.equal(s.mixUps, new Set(Object.values({ ...files, ...letThrough }).map((b) => b.toString('base64'))).size, show);
    assert.equal(s.hits.filter((h) => h.type === 'commit').length, 1, show);
  });

  test('geodata files are binaries: no mix-up is undone in them, but their numbers are read', (t) => {
    const geodata = 'shp shx dbf prj cpg fgb pmtiles mbtiles gpkg parquet arrow pbf mvt geobuf bin sqlite db zip gz br'.split(' ');
    // binary bytes, a long number, and a word as Get-Content | Set-Content -Encoding UTF8 leaves
    // it; the extension in it keeps every blob apart
    const body = (ext) =>
      Buffer.concat([Buffer.from([0x89, 0, 0xff, 0x13]), Buffer.from(` x ${num(18)} ${ext} `), Buffer.from(cp1252(Buffer.from(' caf\u00e9 ')))]);
    const r = sweepRepo(t);
    for (const ext of geodata) r.write(`geo/x.${ext}`, body(ext));
    r.write('geo/x.dat', body('dat')); // the control: not a binary extension
    r.commit();
    const s = r.sweep('--all');
    for (const ext of [...geodata, 'dat']) {
      const h = s.at(`geo/x.${ext}`);
      assert.equal(h.length, 1, `${ext}: ${s.out}`);
      assert.equal(h[0].numbers, 1, `${ext}: ${s.out}`);
    }
    assert.equal(s.mixUps, 1, s.out); // only geo/x.dat
  });
});

describe('numbersInPaths (D18)', () => {
  const id = num(18, 1);
  const id2 = num(19, 2);
  const id3 = num(17, 3);
  const allowance = (path, max = 1) => ({ path, max, why: 'x' });
  const files = {
    'cfg/site.ts': `'${id}'\n`,
    'cfg/copy.ts': `'${id}'\n`, // the same blob as cfg/site.ts, at a path with no allowance
    'other/x.ts': `[${id}]\n`, // the same number in another file
    'cfg/site.ts.bak': `'${id}' \n`, // exact paths only
    'cfg/two.ts': `'${id}' '${id2}'\n`, // two distinct numbers, one allowed
    'cfg/dup.ts': `'${id}', '${id}'\n`, // one distinct number, twice
    'cfg/max2.ts': `'${id}' '${id3}'\n`, // two allowed
  };

  test('up to max distinct numbers in exactly that file, and nowhere else (even as the same blob)', (t) => {
    const allow = {
      ...EMPTY,
      numbersInPaths: [allowance('cfg/site.ts'), allowance('cfg/two.ts'), allowance('cfg/dup.ts'), allowance('cfg/max2.ts', 2)],
    };
    const r = sweepRepo(t, allow);
    for (const [file, content] of Object.entries(files)) r.write(file, content);
    r.commit();
    const s = r.sweep('--all');
    assert.equal(s.code, 1, s.out);
    assert.deepEqual(s.where(), ['cfg/copy.ts', 'cfg/site.ts.bak', 'cfg/two.ts', 'other/x.ts'], s.out);
    assert.match(s.at('cfg/two.ts')[0].finding, /^2 distinct long number\(s\), more than the 1 numbersInPaths allows there$/);
    assert.match(s.out, /4 files with a numbersInPaths allowance/);
  });

  test('control: without the allowances every one of them is a hit', (t) => {
    const r = sweepRepo(t);
    for (const [file, content] of Object.entries(files)) r.write(file, content);
    r.commit();
    const s = r.sweep('--all');
    assert.deepEqual(s.where(), Object.keys(files).sort(), s.out);
  });

  test('--range: a copied or moved file, or a copied or moved directory holding it, is caught', (t) => {
    const r = sweepRepo(t, { ...EMPTY, numbersInPaths: [allowance('cfg/site.ts')] });
    r.write('cfg/site.ts', files['cfg/site.ts']);
    r.write('cfg/notes.txt', 'x\n');
    r.stageAllowlist();
    r.commit();
    const branch = (name, change, want) => {
      r.git(['checkout', '-q', '-b', name, 'main']);
      change();
      r.commit();
      const s = r.sweep('--range', `main..${name}`);
      assert.equal(s.code, want.length ? 1 : 0, `${name}: ${s.out}`);
      assert.deepEqual(s.where(), want, `${name}: ${s.out}`);
      for (const h of s.hits) assert.match(h.finding, /a blob the base already has, placed here by the range/);
      return s;
    };
    branch('copy', () => r.write('docs/leak.ts', files['cfg/site.ts']), ['docs/leak.ts']);
    branch('move', () => r.git(['mv', 'cfg/site.ts', 'cfg/moved.ts']), ['cfg/moved.ts']);
    // a directory: its tree object is the base's, so rev-list lists nothing under it
    branch('dirmove', () => r.git(['mv', 'cfg', 'moved']), ['moved/site.ts']);
    branch('dircopy', () => {
      r.write('again/site.ts', files['cfg/site.ts']);
      r.write('again/notes.txt', 'x\n');
    }, ['again/site.ts']);
    branch('deep', () => {
      r.write('x/y/keep.txt', 'k\n'); // git mv wants the folder to exist
      r.git(['mv', 'cfg', 'x/y/cfg']); // new trees above a reused one
    }, ['x/y/cfg/site.ts']);
    branch('nested', () => {
      r.git(['mv', 'cfg', 'inner']);
      r.write('inner/x.txt', 'y\n'); // a new tree for inner, holding the base's blob
    }, ['inner/site.ts']);
    // control: a change next to the allowed file walks and re-reads it, and lets it be
    const s = branch('next', () => r.write('cfg/other.ts', 'x\n'), []);
    assert.match(s.out, /re-read 1 blob that sat at an allowed path/);
  });

  test('--range: a change to an allowed file prints its counts before and after, never values', (t) => {
    const r = sweepRepo(t, { ...EMPTY, numbersInPaths: [allowance('cfg/site.ts', 3), allowance('cfg/new.ts')] });
    r.write('cfg/site.ts', `'${id}'\n`);
    r.stageAllowlist();
    r.commit();
    r.git(['checkout', '-q', '-b', 'grow']);
    r.write('cfg/site.ts', `'${id}' '${id2}'\n`);
    r.write('cfg/new.ts', `'${id3}'\n`);
    r.commit();
    const s = r.sweep('--range', 'main..grow');
    assertNoLeak(assert, s.out, [id, id2, id3]);
    assert.equal(s.code, 0, s.out); // allowed, so not a failure
    assert.deepEqual(s.changed.sort(), ['cfg/new.ts: numbers (no file) → 1', 'cfg/site.ts: numbers 1 → 2'], s.out);
    // control: a range that leaves them alone prints nothing about them
    r.git(['checkout', '-q', '-b', 'other', 'main']);
    r.write('x.txt', 'x\n');
    r.commit();
    assert.deepEqual(r.sweep('--range', 'main..other').changed, []);
  });

  test('--range: the changed-file line withholds a path holding a long number; printed paths have their controls escaped', (t) => {
    const inPath = num(18, 9);
    const path = `cfg/${inPath}.ts`;
    const r = sweepRepo(t, { ...EMPTY, numbersInPaths: [allowance(path, 3)] });
    r.write(path, `'${id}'\n`);
    r.stageAllowlist();
    r.commit();
    r.git(['checkout', '-q', '-b', 'grow']);
    r.write(path, `'${id}' '${id2}'\n`);
    r.commit();
    const s = r.sweep('--range', 'main..grow');
    assertNoLeak(assert, s.out, [inPath, id, id2]);
    assert.deepEqual(s.changed, ['(path withheld: it contains a match): numbers 1 → 2'], s.out);

    // C0 and C1 controls, the line and paragraph separators, bidi and zero-width format characters,
    // an astral tag
    const ch = (cp) => String.fromCodePoint(cp);
    const odd = [9, 0x202e, 0x85, 0x2028, 0x1f, 0x2066, 0x200b, 0xe0001, 0x2029];
    const raw = `cfg/a${odd.map((cp, i) => `${ch(cp)}${'bcdefghij'[i]}`).join('')}.ts`;
    const esc = (cp) => (cp === 9 ? `${BSL}t` : cp > 0xffff ? `${BSL}u{${cp.toString(16)}}` : `${BSL}u${cp.toString(16).padStart(4, '0')}`);
    const shown = `cfg/a${odd.map((cp, i) => `${esc(cp)}${'bcdefghij'[i]}`).join('')}.ts`;
    r.git(['checkout', '-q', '-b', 'odd', 'main']);
    r.allowlist({ ...EMPTY, numbersInPaths: [allowance(path, 3), allowance(raw)] });
    r.stageAllowlist();
    r.commit();
    const o = r.sweep('--range', 'main..odd');
    assertNoLeak(assert, o.out, [inPath]);
    assert.ok(o.out.includes(`+ a numbersInPaths entry for ${shown} (max 1)`), o.out);
    for (const cp of odd) assert.ok(!o.out.includes(ch(cp)), `U+${cp.toString(16)} reached the output`);
  });

  test('an entry whose path is a folder or a submodule is invalid (exit 2), not a crash', (t) => {
    const r = sweepRepo(t);
    r.write('cfg/site.ts', `'${id}'\n`);
    r.commit();
    r.git(['update-index', '--add', '--cacheinfo', `160000,${r.git(['rev-parse', 'HEAD']).trim()},vendor/lib`]);
    r.git(['commit', '-q', '-m', 'c']); // a submodule entry
    r.write('later/x.txt', 'y\n'); // a folder only in the working tree
    for (const [path, want] of [
      ['cfg', /numbersInPaths\[0\]: its path is a folder at HEAD, not a file/],
      ['vendor/lib', /numbersInPaths\[0\]: its path is a submodule at HEAD, not a file/],
      ['later', /numbersInPaths\[0\]: its path is a folder in the working tree, not a file/],
    ]) {
      r.allowlist({ ...EMPTY, numbersInPaths: [allowance(path)] });
      const s = r.sweep('--all');
      assert.equal(s.code, 2, s.out);
      assert.match(s.out, want);
      assert.ok(!hasStackTrace(s.out), s.out);
    }
    // --range: an allowed file that the head turns into a folder
    r.allowlist({ ...EMPTY, numbersInPaths: [allowance('cfg/site.ts')] });
    r.stageAllowlist();
    r.commit();
    r.git(['checkout', '-q', '-b', 'folder']);
    r.git(['rm', '-q', 'cfg/site.ts']);
    r.write('cfg/site.ts/inner.txt', 'z\n');
    r.commit();
    const s = r.sweep('--range', 'main..folder');
    assert.equal(s.code, 2, s.out);
    assert.match(s.out, /its path is a folder at folder, not a file/);
    assert.ok(!hasStackTrace(s.out), s.out);
    // ... and drops its entry, which is allowed: the change line says what's there now
    r.git(['checkout', '-q', '-b', 'gone', 'main']);
    r.allowlist(EMPTY);
    r.stageAllowlist();
    r.git(['rm', '-q', 'cfg/site.ts']);
    r.write('cfg/site.ts/inner.txt', 'z\n');
    r.commit();
    const g = r.sweep('--range', 'main..gone');
    assert.equal(g.code, 0, g.out);
    assert.deepEqual(g.changed, ['cfg/site.ts: numbers 1 → (not a file)'], g.out);
    assert.ok(!hasStackTrace(g.out), g.out);
  });

  test('an entry that is not one exact path, carries a value, or lacks a max from 1 to 20 or a why is invalid (exit 2)', (t) => {
    const r = sweepRepo(t);
    r.write('a.txt', 'x\n');
    r.commit();
    const bad = [
      { ...allowance('cfg/site.ts'), value: id },
      allowance('cfg/*.ts'),
      allowance('./cfg/site.ts'),
      allowance('/cfg/site.ts'),
      allowance('cfg\\site.ts'),
      allowance('cfg/../site.ts'),
      allowance('cfg/'),
      allowance('cfg/site.ts', 0),
      allowance('cfg/site.ts', 21),
      allowance('cfg/site.ts', -1),
      allowance('cfg/site.ts', '1'),
      allowance('cfg/site.ts', 1.5),
      { path: 'cfg/site.ts', why: 'x' },
      { path: 'cfg/site.ts', max: 1 },
      { path: 'cfg/site.ts', max: 1, why: ' ' },
    ];
    for (const entry of bad) {
      r.allowlist({ ...EMPTY, numbersInPaths: [entry] });
      const s = r.sweep('--all');
      assert.equal(s.code, 2, `${JSON.stringify({ ...entry, value: undefined })}: ${s.out}`);
      assert.match(s.out, /numbersInPaths\[0\]/);
      assertNoLeak(assert, s.out, [id]);
    }
    r.allowlist({ ...EMPTY, numbersInPaths: [allowance('a.txt'), allowance('a.txt')] });
    assert.equal(r.sweep('--all').code, 2);
    r.allowlist({ ...EMPTY, numbersInPaths: {} });
    assert.equal(r.sweep('--all').code, 2);
    for (const max of [1, 20]) {
      r.allowlist({ ...EMPTY, numbersInPaths: [allowance('a.txt', max)] }); // control
      const s = r.sweep('--all');
      assert.equal(s.code, 0, s.out);
    }
  });

  test('--range: adding an entry or raising a max needs --accept-allowlist-change; lowering one does not', (t) => {
    const r = sweepRepo(t, { ...EMPTY, numbersInPaths: [allowance('cfg/site.ts', 2)] });
    r.write('cfg/site.ts', files['cfg/site.ts']);
    r.stageAllowlist();
    r.commit();

    r.git(['checkout', '-q', '-b', 'add']);
    r.allowlist({ ...EMPTY, numbersInPaths: [allowance('cfg/site.ts', 2), allowance('cfg/new.ts')] });
    r.write('cfg/new.ts', `'${id2}'\n`);
    r.stageAllowlist();
    r.commit();
    let s = r.sweep('--range', 'main..add');
    assert.equal(s.code, 1, s.out);
    assert.match(s.out, /\+ a numbersInPaths entry for cfg\/new\.ts \(max 1\), why: "x"/);
    assert.deepEqual(s.where(), ['cfg/new.ts'], s.out); // judged by the base's allowlist
    s = r.sweep('--range', 'main..add', '--accept-allowlist-change');
    assert.equal(s.code, 0, s.out);

    r.git(['checkout', '-q', '-b', 'raise', 'main']);
    r.allowlist({ ...EMPTY, numbersInPaths: [allowance('cfg/site.ts', 3)] });
    r.stageAllowlist();
    r.commit();
    s = r.sweep('--range', 'main..raise');
    assert.equal(s.code, 1, s.out);
    assert.match(s.out, /max raised from 2 to 3/);
    assert.equal(r.sweep('--range', 'main..raise', '--accept-allowlist-change').code, 0);

    r.git(['checkout', '-q', '-b', 'lower', 'main']);
    r.allowlist({ ...EMPTY, numbersInPaths: [allowance('cfg/site.ts', 1)] });
    r.stageAllowlist();
    r.commit();
    s = r.sweep('--range', 'main..lower');
    assert.equal(s.code, 0, s.out);
    assert.match(s.out, /max lowered from 2 to 1/);
  });
});

describe('the allowlist since D77', () => {
  test('the names and namesInPaths lists of an older allowlist are not read: in the working tree, as a --range base, or as its head', (t) => {
    // names that were no match, and a names allowance on a folder: once invalid, now not read
    const older = {
      names: [{ value: 'placeholder-word', why: 'x' }],
      numbers: [{ value: num(18, 1), why: 'x' }],
      namesInPaths: [
        { path: 'data/board.json', why: 'x' },
        { path: 'data', why: 'x' },
      ],
    };
    const r = sweepRepo(t, older);
    r.write('data/board.json', '["x"]\n');
    r.write('a.txt', `${num(18, 1)}\n`); // allowlisted: the numbers list is still read
    r.stageAllowlist();
    r.commit();
    let s = r.sweep('--all');
    assert.equal(s.code, 0, s.out);
    assert.match(s.out, /\(1 allowlisted, 0 files with a numbersInPaths allowance\).*Nothing found\./);
    // a namesInPaths file allows no numbers
    r.git(['checkout', '-q', '-b', 'leak']);
    r.write('data/board.json', `["${num(18, 2)}"]\n`);
    r.commit();
    s = r.sweep('--range', 'main..leak');
    assert.equal(s.code, 1, s.out);
    assert.deepEqual(s.where(), ['data/board.json'], s.out);
    // a head that drops them changes nothing the sweep reads: no change lines, its own allowlist
    r.git(['checkout', '-q', '-b', 'drop', 'main']);
    r.allowlist({ numbers: older.numbers });
    r.stageAllowlist();
    r.commit();
    s = r.sweep('--range', 'main..drop');
    assert.equal(s.code, 0, s.out);
    assert.doesNotMatch(s.out, /this range changes/);
    assert.match(s.out, /Allowlist from drop\. Nothing found\./);
    // ... and one that adds a names entry back adds nothing the sweep reads
    r.git(['checkout', '-q', '-b', 'readd', 'drop']);
    r.allowlist(older);
    r.stageAllowlist();
    r.commit();
    s = r.sweep('--range', 'drop..readd');
    assert.equal(s.code, 0, s.out);
    assert.doesNotMatch(s.out, /this range changes/);
  });

  test("this repo's allowlist: numbers, numbersInPaths and homeFolders only, each why saying what its value is, not which task found it", () => {
    const allow = JSON.parse(readFileSync(join(repoRoot, ALLOWLIST), 'utf8'));
    assert.deepEqual(Object.keys(allow).sort(), ['$comment', 'homeFolders', 'numbers', 'numbersInPaths']);
    for (const e of [...allow.numbers, ...allow.numbersInPaths, ...allow.homeFolders]) {
      assert.ok(typeof e.why === 'string' && e.why.trim(), 'an entry without a why');
      assert.doesNotMatch(e.why, /\bT-\d{3}/, 'a why names a task');
    }
    assert.ok(allow.numbersInPaths.every((e) => Number.isInteger(e.max)));
  });
});

describe('allowlist whys and JSON errors never echo a value', () => {
  test('a why that holds a long number is withheld and the entry invalid (exit 2)', (t) => {
    const r = sweepRepo(t);
    r.write('f.txt', 'x\n');
    r.commit();
    // (A why may name what the allowlist in use already allows: --all trusts the working tree's.
    // The --range test below covers a why that repeats the value its own entry adds.)
    const bad = [
      { numbers: [{ value: num(18, 1), why: `and ${num(19, 2)}` }] },
      { numbers: [{ value: num(18, 1), why: `see uid${num(17, 3)}n` }] },
      { ...EMPTY, numbersInPaths: [{ path: 'f.txt', max: 1, why: `for <@${num(20, 4)}>` }] },
    ];
    for (const allow of bad) {
      r.allowlist(allow);
      const s = r.sweep('--all');
      assertNoLeak(assert, s.out, [num(19, 2), num(17, 3), num(20, 4)]);
      assert.equal(s.code, 2, s.out);
      assert.match(s.out, /\(why withheld: it contains a match\)/);
    }
    r.allowlist({ numbers: [{ value: num(18, 1), why: `the same as ${num(18, 1)}` }] }); // control
    const s = r.sweep('--all');
    assert.equal(s.code, 0, s.out);
  });

  test('--range: the change lines withhold such a why, also for a number the branch allowlists', (t) => {
    const added = num(18, 1);
    const other = num(19, 2);
    const r = sweepRepo(t);
    r.write('f.txt', 'x\n');
    r.stageAllowlist();
    r.commit();
    for (const [branch, why] of [
      ['other', `like ${other}`],
      ['own', `like ${added}`],
    ]) {
      r.git(['checkout', '-q', '-b', branch, 'main']);
      r.allowlist({ numbers: [{ value: added, why }] });
      r.stageAllowlist();
      r.commit();
      for (const extra of [[], ['--accept-allowlist-change']]) {
        const s = r.sweep('--range', `main..${branch}`, ...extra);
        assertNoLeak(assert, s.out, [added, other]);
        assert.equal(s.code, 2, s.out);
        assert.match(s.out, /\+ a numbers entry, \(why withheld: it contains a match\)/);
      }
    }
    // a path-scoped change names its file, unless the path itself matches
    r.git(['checkout', '-q', '-b', 'path', 'main']);
    r.allowlist({ ...EMPTY, numbersInPaths: [{ path: `cfg/${num(18, 5)}.ts`, max: 1, why: 'x' }] });
    r.stageAllowlist();
    r.commit();
    const p = r.sweep('--range', 'main..path');
    assertNoLeak(assert, p.out, [num(18, 5)]);
    assert.match(p.out, /\+ a numbersInPaths entry for \(path withheld: it contains a match\) \(max 1\), why: "x"/);
    // control: a clean why is shown, and the value still isn't
    r.git(['checkout', '-q', '-b', 'clean', 'main']);
    r.allowlist({ numbers: [{ value: added, why: 'x' }] });
    r.stageAllowlist();
    r.commit();
    const s = r.sweep('--range', 'main..clean');
    assertNoLeak(assert, s.out, [added]);
    assert.equal(s.code, 1, s.out);
    assert.match(s.out, /\+ a numbers entry, why: "x"/);
  });

  test('a JSON error gives the file and the position, never a snippet', (t) => {
    const id = num(18, 7);
    const head = id.slice(0, 9); // what V8 quotes of it: the 9 characters after the token it stops at
    const r = sweepRepo(t);
    r.write('f.txt', 'x\n');
    r.stageAllowlist();
    r.commit();
    const broken = `{\n  "numbers": [{ "value": "${id}" "why": "x" }]\n}\n`;
    const at = broken.indexOf('"why"');
    const column = at - (broken.lastIndexOf('\n', at) + 1) + 1;
    const truncated = `{ "numbers": [{ "value": "${id}`;
    // A token JSON hasn't got is where V8's own message quotes the text: `Unexpected token …, "<text>" is not valid JSON`
    const unquoted = `{ "numbers": [{ "value": '${id}', "why": "x" }] }`;
    let quoted = false;
    try {
      JSON.parse(unquoted);
    } catch (err) {
      quoted = err.message.includes(head); // never asserted on the message itself: it holds the value
    }
    assert.ok(quoted, "V8's message quotes the text here");
    for (const [text, where] of [
      [unquoted, 'at line 1, column '],
      [broken, `at line 2, column ${column} (character ${at})`],
      [truncated, `at line 1, column ${truncated.length + 1} (character ${truncated.length})`],
    ]) {
      r.allowlist(text);
      const s = r.sweep('--all');
      assertNoLeak(assert, s.out, [head]);
      assert.equal(s.code, 2, s.out);
      assert.ok(s.out.includes(`tooling/privacy-allowlist.json isn't valid JSON ${where}`), s.out);
    }
    // --range reads it from the head commit
    r.git(['checkout', '-q', '-b', 'broken']);
    r.allowlist(broken);
    r.stageAllowlist();
    r.commit();
    const s = r.sweep('--range', 'main..broken');
    assertNoLeak(assert, s.out, [head]);
    assert.equal(s.code, 2, s.out);
    assert.ok(s.out.includes(`broken:tooling/privacy-allowlist.json isn't valid JSON at line 2`), s.out);
  });
});

describe('ref names (--all)', () => {
  test('a branch or tag with a long number in its name fails with the name withheld', (t) => {
    const id = num(18, 6);
    const r = sweepRepo(t);
    r.write('f.txt', 'x\n');
    r.commit();
    let s = r.sweep('--all');
    assert.equal(s.code, 0, s.out); // control
    assert.match(s.out, /and 1 ref name\./);

    for (const [make, undo] of [
      [
        ['branch', `task/${id}`],
        ['branch', '-D', `task/${id}`],
      ],
      [
        ['branch', `fix-${id}n`],
        ['branch', '-D', `fix-${id}n`],
      ],
      [
        ['branch', id],
        ['branch', '-D', id],
      ],
      [
        ['tag', `v1-${id}`],
        ['tag', '-d', `v1-${id}`],
      ],
    ]) {
      r.git(make);
      s = r.sweep('--all');
      assertNoLeak(assert, s.out, [id]);
      assert.equal(s.code, 1, s.out);
      assert.deepEqual(s.refs, [{ numbers: 1 }], s.out);
      assert.equal(s.hits.length, 0, s.out); // only the name: the objects are clean
      r.git(undo);
    }
    assert.equal(r.sweep('--all').code, 0); // control: gone again
  });
});

describe('paths and entry names', () => {
  test('a clean blob the base has, placed under a file name that holds a long number, is caught by the entry name', (t) => {
    const id = num(18, 8);
    const r = sweepRepo(t);
    r.write('a.txt', 'x\n');
    r.commit();
    r.git(['checkout', '-q', '-b', 'named']);
    r.write(`docs/${id}.txt`, 'x\n'); // the same blob: rev-list lists neither it nor its path
    r.commit();
    const s = r.sweep('--range', 'main..named');
    assertNoLeak(assert, s.out, [id]);
    assert.equal(s.code, 1, s.out);
    assert.deepEqual(
      s.hits.map((h) => [h.type, h.where, h.finding]),
      [['tree', 'docs', '1 entry name(s) with a match (withheld)']],
      s.out,
    );
  });

  test('control characters in a printed path are escaped, so a file name cannot forge a line', (t) => {
    const r = sweepRepo(t);
    r.write('a.txt', 'x\n');
    r.commit();
    // NTFS can't hold such a name, so the tree is written with git mktree
    const NL = String.fromCharCode(10);
    const blob = r.git(['hash-object', '-w', '--stdin'], `'${num(18)}'${NL}`).trim();
    const forged = `a${NL}  blob ${'0'.repeat(40)} b.txt: 0 distinct long number(s)${String.fromCharCode(27)}[2K`;
    const tree = r.git(['mktree', '-z'], `100644 blob ${blob}${String.fromCharCode(9)}${forged}${String.fromCharCode(0)}`).trim();
    const parent = r.git(['rev-parse', 'HEAD']).trim();
    const commit = r.git(['commit-tree', tree, '-p', parent, '-m', 'c']).trim();
    r.git(['update-ref', 'refs/heads/forged', commit]);
    const s = r.sweep('--range', 'main..forged');
    assert.equal(s.code, 1, s.out);
    const blobLines = s.out.split(/\r?\n/).filter((l) => l.startsWith('  blob '));
    assert.equal(blobLines.length, 1, s.out); // the forged "line" stays inside the real one
    assert.ok(blobLines[0].startsWith(`  blob ${blob} a${BSL}n  blob ${'0'.repeat(40)} b.txt`), s.out);
    assert.ok(blobLines[0].endsWith(`${BSL}u001b[2K: 1 distinct long number(s)`), s.out);
    assert.ok(!s.out.includes(String.fromCharCode(27)), 'an escape character reached the output');
  });
});

// Home folder paths are built at run time, so that this file holds none (the sweep reads it too).
// jdoe and user1 are synthetic accounts; no output may hold them.
const NAMES = ['jdoe', 'user1'];
const winHome = (sep, ...parts) => ['C:', 'Users', ...parts].join(sep); // a Windows home folder
const home = (folder, ...parts) => ['', folder, ...parts].join('/'); // a Users, home or root folder

describe('home folder paths', () => {
  test('each shape, in any case, on any drive, with or without a separator after the name, is caught by line and shape', (t) => {
    const r = sweepRepo(t);
    const cases = {
      'h01.txt': [winHome(BSL, 'jdoe', 'x'), ['2 C:\\Users']],
      'h02.txt': [winHome('/', 'jdoe', 'x'), ['2 C:/Users']],
      'h03.txt': [home('Users', 'jdoe', 'x'), ['2 /Users']],
      'h04.txt': [home('home', 'jdoe', 'x'), ['2 /home']],
      'h05.txt': [home('root', 'x'), ['2 /root']],
      'h06.txt': [`d:${['', 'users', 'user1', ''].join(BSL)}`, ['2 D:\\Users']], // lower case, another drive
      'h07.txt': [`E:${home('USERS', 'jdoe')}`, ['2 E:/Users']], // upper case, nothing after the name
      'h08.txt': [`see ${home('HOME', 'user1')}.`, ['2 /home']],
      'h09.txt': [home('c', 'Users', 'jdoe', 'x'), ['2 /Users']], // Git Bash
      'h10.txt': [home('mnt', 'c', 'Users', 'jdoe', ''), ['2 /Users']], // WSL
      'h11.txt': [`${BSL}${BSL}${['wsl$', 'Ubuntu', 'home', 'jdoe', 'x'].join(BSL)}`, ['2 \\home']], // WSL from Windows
      'h12.txt': [winHome(BSL, 'jdoe x', 'y'), ['2 C:\\Users']], // a name with a space in it
      'h13.txt': [`"${winHome(BSL, 'jdoe')}"`, ['2 C:\\Users']], // in quotes, nothing after it
      'h14.txt': [['', 'root', 'x'].join(BSL), ['2 \\root']],
      'h15.txt': [`${home('home', 'jdoe', 'a')} ${home('home', 'jdoe', 'b')}\n${winHome(BSL, 'user1', '')}`, ['2 /home', '3 C:\\Users']],
      'h16.txt': [home('home', 'root', 'x'), ['2 /home']], // root's name, in a home folder
      'h17.txt': [`<code>${home('home', 'jdoe')}</code>`, ['2 /home']],
    };
    const clean = {
      // no name: nothing after the folder, or no letter or digit in the segment
      'c01.txt': `${home('home', '')} ${winHome(BSL, '')} ${home('home', '\u2026', 'x')} ${home('Users', '')}, ${home('home', '-', '')}\n`,
      // the pattern's own text, as a test of the build output writes it
      'c02.txt': `/${BSL}/home${BSL}/[^/${BSL}s]+${BSL}//\n`,
      // other folders, or root with no separator after it
      'c03.txt': `${home('homes', 'jdoe')} ${home('user', 'jdoe')} ${home('myhome', 'jdoe')} xhome/jdoe ${home('root')} ${home('rootfs', 'x')} ${home('Users')}\n`,
    };
    for (const [file, [content]] of Object.entries(cases)) r.write(file, `x\n${content}\n`);
    for (const [file, content] of Object.entries(clean)) r.write(file, content);
    r.commit();
    const s = r.sweep('--all');
    assertNoLeak(assert, s.out, NAMES);
    assert.equal(s.code, 1, s.out);
    assert.deepEqual(s.where(), Object.keys(cases).sort(), s.out);
    for (const [file, [, places]] of Object.entries(cases)) {
      const [h] = s.at(file);
      assert.deepEqual([h.home, h.places, h.numbers], [places.length, places, 0], `${file}: ${s.out}`);
    }
  });

  test('escaped: in JSON and JS strings, JSON inside JSON, \\/, and every separator written as an escape', (t) => {
    const r = sweepRepo(t);
    const esc = (s) => JSON.stringify(s).slice(1, -1);
    const cases = {
      'e01.json': [`{"p":"${esc(winHome(BSL, 'jdoe', 'x'))}"}`, 'C:\\Users'], // backslashes doubled
      'e02.json': [`{"o":"${esc(`{"p":"${esc(winHome(BSL, 'jdoe'))}"}`)}"}`, 'C:\\Users'], // ... and doubled again
      'e03.js': [`const p = '${home('home', 'jdoe', '').replaceAll('/', `${BSL}/`)}';`, '/home'], // \/ (a run with a slash in it is a slash)
      'e04.json': [`{"p":"${winHome(`${BSL}u005c`, 'jdoe')}"}`, 'C:\\Users'], // \u005c: only once decoded
      'e05.html': [`<p>${home('home', 'jdoe', '').replaceAll('/', '&#47;')}</p>`, '/home'], // &#47;
      'e06.js': [`'${home('Users', 'user1').replaceAll('/', `${BSL}u002f`)}'`, '/Users'],
      'e07.html': [`<p>${home('home', 'jdoe', '').replaceAll('/', '&amp;#x2f;')}</p>`, '/home'],
    };
    for (const [file, [content]] of Object.entries(cases)) r.write(file, `${content}\n`);
    r.commit();
    const s = r.sweep('--all');
    assertNoLeak(assert, s.out, NAMES);
    assert.deepEqual(s.where(), Object.keys(cases).sort(), s.out);
    for (const [file, [, shape]] of Object.entries(cases)) assert.deepEqual(s.at(file)[0].places, [`1 ${shape}`], `${file}: ${s.out}`);
    assert.match(s.out, /with \\u or &# escapes, so also read decoded: 4;/); // e04-e07: e01-e03 are caught as they are
  });

  test('UTF-16: with a BOM (LE or BE), without one, appended to UTF-8 by >>, inside a binary, from an odd byte', (t) => {
    const r = sweepRepo(t);
    const files = {
      'u01.txt': Buffer.concat([BOM_LE, le(`${winHome(BSL, 'jdoe', 'x')}\r\n`)]),
      'u02.txt': Buffer.concat([BOM_BE, be(`${home('home', 'jdoe', 'x')}\n`)]),
      'u03.txt': le(`x ${home('Users', 'user1', '')} x\r\n`),
      'u04.txt': Buffer.concat([Buffer.from('x y\n'), le(`${winHome(BSL, 'user1')}\r\n`)]),
      'u05.bin': Buffer.concat([PNG, Buffer.from([1, 2, 3]), le(home('home', 'jdoe', '.cargo')), Buffer.from([0, 0]), PNG]),
      'u06.dat': Buffer.concat([Buffer.from([0x41]), le(home('root', 'x'))]),
    };
    for (const [file, content] of Object.entries(files)) r.write(file, content);
    r.write('c01.txt', Buffer.concat([BOM_LE, le('x\r\n')])); // control
    r.commit();
    const s = r.sweep('--all');
    assertNoLeak(assert, s.out, NAMES);
    assert.deepEqual(s.where(), Object.keys(files).sort(), s.out);
    for (const file of Object.keys(files)) assert.ok(s.at(file)[0].home >= 1, `${file}: ${s.out}`);
  });

  test("every word of this repo's homeFolders passes in each shape, with a full stop or a bracket after it; glued to more letters or digits, or in another case, it does not", (t) => {
    const allow = JSON.parse(readFileSync(join(repoRoot, ALLOWLIST), 'utf8'));
    const words = allow.homeFolders.map((e) => e.value);
    assert.ok(words.length >= 9, 'the placeholders, runner and @me');
    const forms = (w) => [
      winHome(BSL, w, 'x'),
      winHome('/', w, 'x'),
      winHome(BSL, w),
      JSON.stringify(winHome(BSL, w, '')),
      home('Users', w, 'x'),
      home('home', w),
      `(${home('home', w)}),`,
      `${home('home', w)}.`,
    ];
    const r = sweepRepo(t, allow);
    words.forEach((w, i) => {
      r.write(`ok/w${i}.txt`, `${forms(w).join('\n')}\n`);
      const glued = [
        `${w}x`,
        `${w}2`,
        `${w}.x`,
        `${w}-x`,
        ...(w.toLowerCase() !== w ? [w.toLowerCase()] : []),
        ...(w.toUpperCase() !== w ? [w.toUpperCase()] : []),
      ];
      r.write(`no/w${i}.txt`, `${glued.map((g) => home('home', g, '')).join('\n')}\n`);
    });
    r.write('no/root.txt', `${home('root', 'x')}\n`); // root's name isn't one of them
    r.commit();
    const s = r.sweep('--all');
    assert.equal(s.code, 1, s.out);
    words.forEach((w, i) => {
      assert.equal(s.at(`ok/w${i}.txt`).length, 0, `word ${i}: ${s.out}`);
      const lower = w.toLowerCase() !== w ? 1 : 0;
      const upper = w.toUpperCase() !== w ? 1 : 0;
      assert.equal(s.at(`no/w${i}.txt`)[0]?.home, 4 + lower + upper, `word ${i}: ${s.out}`);
    });
    assert.equal(s.at('no/root.txt').length, 1, s.out);

    // control: without the words, every form of every word with a letter or digit is a hit
    r.allowlist(EMPTY);
    const c = r.sweep('--all');
    words.forEach((w, i) => {
      const want = /[\p{L}\p{N}]/u.test(w) ? forms(w).length : 0; // a name holds a letter or digit: ~ alone is none
      assert.equal(c.at(`ok/w${i}.txt`)[0]?.home ?? 0, want, `word ${i}: ${c.out}`);
    });
  });

  test('a planted Windows home folder path fails --all and --range; one with an allowed word passes', (t) => {
    const r = sweepRepo(t, { ...EMPTY, homeFolders: [{ value: '<you>', why: 'x' }] });
    r.write('a.txt', `${winHome('/', '<you>', 'x')}\n`);
    r.stageAllowlist();
    r.commit();
    for (const args of [['--all'], ['--range', 'main..main']]) assert.equal(r.sweep(...args).code, 0, args.join(' '));
    r.git(['checkout', '-q', '-b', 'leak']);
    r.write('docs/notes.md', `# Notes\n\nSee ${winHome('/', 'jdoe', 'x')}.\n`);
    r.write('docs/ok.md', `See ${winHome('/', '<you>', 'x')}.\n`);
    r.commit();
    for (const args of [['--all'], ['--range', 'main..leak']]) {
      const s = r.sweep(...args);
      assertNoLeak(assert, s.out, NAMES);
      assert.equal(s.code, 1, `${args}: ${s.out}`);
      assert.deepEqual(s.where(), ['docs/notes.md'], `${args}: ${s.out}`);
      assert.match(s.at('docs/notes.md')[0].finding, /^1 home folder path\(s\), the name withheld: line 3 \(C:\/Users\)$/, s.out);
      assert.match(s.out, /1 allowed word for the name/);
    }
  });

  test('in a commit message, a tree entry name, a path and a ref name, withheld', (t) => {
    const r = sweepRepo(t);
    r.write('a.txt', 'x\n');
    r.commit();
    r.git(['checkout', '-q', '-b', 'msg']);
    r.write('b.txt', 'y\n');
    r.commit(`Fix\n\nBuilt in ${winHome(BSL, 'jdoe', 'x')}\n`);
    let s = r.sweep('--range', 'main..msg');
    assertNoLeak(assert, s.out, NAMES);
    assert.deepEqual(
      s.hits.map((h) => [h.type, h.where, h.places]),
      [['commit', '(commit message)', ['8 C:\\Users']]], // tree, parent, author, committer, a blank line, then the message
      s.out,
    );

    r.git(['checkout', '-q', '-b', 'path', 'main']);
    r.write(`docs/${home('home', 'user1', 'a.txt').slice(1)}`, 'z\n');
    r.commit();
    s = r.sweep('--range', 'main..path');
    assertNoLeak(assert, s.out, NAMES);
    assert.equal(s.code, 1, s.out);
    assert.deepEqual(
      s.hits.map((h) => [h.type, h.where, h.finding]).sort(),
      [
        ['blob', '(path withheld: it matches too, a home folder path)', 'only the path'],
        ['tree', '(a folder in a home folder, the name withheld)', "1 home folder path(s) among its folders' names"],
        ['tree', '(path withheld: it matches too, a home folder path)', 'only the path'],
      ],
      s.out,
    );

    // an entry name with backslashes (NTFS can't hold one, so the tree is written with git mktree)
    const blob = r.git(['hash-object', '-w', '--stdin'], 'q\n').trim();
    const tree = r.git(['mktree', '-z'], `100644 blob ${blob}\t${winHome(BSL, 'jdoe', 'x.txt')}\0`).trim();
    const commit = r.git(['commit-tree', tree, '-p', r.git(['rev-parse', 'main']).trim(), '-m', 'c']).trim();
    r.git(['update-ref', 'refs/heads/entry', commit]);
    s = r.sweep('--range', 'main..entry');
    assertNoLeak(assert, s.out, NAMES);
    assert.ok(
      s.hits.some((h) => h.type === 'tree' && h.where === '(root tree)' && h.finding === '1 entry name(s) with a match (withheld)'),
      s.out,
    );

    r.git(['checkout', '-q', 'main']);
    r.git(['branch', '-D', 'msg', 'path', 'entry']);
    r.git(['branch', `fix${home('home', 'jdoe', 'x')}`, 'main']);
    s = r.sweep('--all');
    assertNoLeak(assert, s.out, NAMES);
    assert.equal(s.code, 1, s.out);
    assert.deepEqual(s.refs, [{ home: true }], s.out);
    assert.equal(s.hits.length, 0, s.out);
  });

  test('a blob with long numbers and a home folder path gets one line with both', (t) => {
    const r = sweepRepo(t);
    r.write('both.txt', `${num(18, 1)}\n${home('home', 'jdoe', '')}\n`);
    r.commit();
    const s = r.sweep('--all');
    assertNoLeak(assert, s.out, [...NAMES, num(18, 1)]);
    assert.deepEqual(
      s.hits.map((h) => [h.where, h.numbers, h.places]),
      [['both.txt', 1, ['2 /home']]],
      s.out,
    );
    assert.match(s.hits[0].finding, /^1 distinct long number\(s\); 1 home folder path\(s\), the name withheld: line 2 \(\/home\)$/);
  });

  test('more than five places: five shown, and how many more', (t) => {
    const r = sweepRepo(t);
    r.write('many.txt', `${Array.from({ length: 7 }, () => home('home', 'jdoe', '')).join('\n')}\n`);
    r.commit();
    const s = r.sweep('--all');
    assert.equal(s.at('many.txt')[0].home, 7, s.out);
    assert.deepEqual(s.at('many.txt')[0].places, ['1 /home', '2 /home', '3 /home', '4 /home', '5 /home'], s.out);
    assert.match(s.at('many.txt')[0].finding, /, and 2 more$/);
  });

  test('a folder that is moved or copied into a home folder, or has the same content as one, is caught by its tree entries', (t) => {
    const r = sweepRepo(t);
    r.write('a/keep.txt', 'k\n');
    r.commit();
    const FOLDER = /^ {2}tree [0-9a-f]{40,64} \(a folder in a home folder, the name withheld\): 1 home folder path\(s\) among its folders' names$/m;
    // same content: home/jdoe/ is a's tree, so git lists no new path for what's inside it
    r.git(['checkout', '-q', '-b', 'same']);
    r.write(`docs${home('home', 'jdoe', 'keep.txt')}`, 'k\n');
    r.commit();
    // moved: users/user1/ keeps its tree (a folder's name counts in any case)
    r.git(['checkout', '-q', '-b', 'moved', 'main']);
    r.write(`x${home('users', 'user1', 'keep.txt')}`, 'm\n');
    r.commit();
    r.git(['mv', 'x', 'y']);
    r.commit();
    for (const args of [['--range', 'main..same'], ['--range', 'moved~1..moved'], ['--all']]) {
      const s = r.sweep(...args);
      assertNoLeak(assert, s.out, NAMES);
      assert.equal(s.code, 1, `${args}: ${s.out}`);
      assert.match(s.out, FOLDER, `${args}: ${s.out}`);
    }
  });

  test('a name that is only the start of an allowed word is not allowed', (t) => {
    const r = sweepRepo(t, { ...EMPTY, homeFolders: [{ value: 'runner', why: 'x' }] });
    r.write('a.txt', `${home('home', 'runner', 'x')}\n${home('home', 'runne', 'x')}\n`);
    r.stageAllowlist();
    r.commit();
    const s = r.sweep('--all');
    assert.equal(s.code, 1, s.out);
    assert.deepEqual(s.at('a.txt')[0].places, ['2 /home'], s.out);
  });

  test('in a tag message too', (t) => {
    const r = sweepRepo(t);
    r.write('a.txt', 'x\n');
    r.commit();
    r.git(['tag', '-a', 'v1', '-m', `Built in ${winHome(BSL, 'jdoe', 'x')}`]);
    const s = r.sweep('--all');
    assertNoLeak(assert, s.out, NAMES);
    assert.equal(s.code, 1, s.out);
    const tags = s.hits.filter((h) => h.type === 'tag');
    assert.equal(tags.length, 1, s.out);
    assert.match(tags[0].finding, /^1 home folder path\(s\), the name withheld: line \d+ \(C:\\Users\)$/, s.out);
  });
});

describe('the allowlist: homeFolders', () => {
  const entry = (value, why = 'x') => ({ value, why });

  test('--range: adding a word needs --accept-allowlist-change, and the change line never shows it; removing or rewording one does not', (t) => {
    const r = sweepRepo(t, { ...EMPTY, homeFolders: [entry('<you>')] });
    r.write('a.txt', `${home('home', '<you>', 'x')}\n`);
    r.stageAllowlist();
    r.commit();
    assert.equal(r.sweep('--all').code, 0);

    r.git(['checkout', '-q', '-b', 'add']);
    r.allowlist({ ...EMPTY, homeFolders: [entry('<you>'), entry('jdoe', 'y')] });
    r.write('b.txt', `${home('home', 'jdoe', 'x')}\n`);
    r.stageAllowlist();
    r.commit();
    let s = r.sweep('--range', 'main..add');
    assertNoLeak(assert, s.out, NAMES);
    assert.equal(s.code, 1, s.out);
    assert.match(s.out, /1 entry added or raised, 0 removed, 0 reworded or lowered\.\n {2}\+ a homeFolders entry, why: "y"\n/);
    assert.deepEqual(s.where(), ['b.txt'], s.out); // judged by the base's allowlist
    s = r.sweep('--range', 'main..add', '--accept-allowlist-change');
    assertNoLeak(assert, s.out, NAMES);
    assert.equal(s.code, 0, s.out);

    r.git(['checkout', '-q', '-b', 'remove', 'main']);
    r.allowlist(EMPTY);
    r.stageAllowlist();
    r.commit();
    s = r.sweep('--range', 'main..remove');
    assert.equal(s.code, 0, s.out);
    assert.match(s.out, /- a homeFolders entry, why: "x"/);
    assert.match(s.out, /Allowlist from remove\./);

    r.git(['checkout', '-q', '-b', 'reword', 'main']);
    r.allowlist({ ...EMPTY, homeFolders: [entry('<you>', 'z')] });
    r.stageAllowlist();
    r.commit();
    s = r.sweep('--range', 'main..reword');
    assert.equal(s.code, 0, s.out);
    assert.match(s.out, /~ a homeFolders entry, now why: "z"/);
  });

  test('a why holding a home folder path is withheld and the entry invalid; so is a value that is not one path segment (exit 2)', (t) => {
    const r = sweepRepo(t);
    r.write('a.txt', 'x\n');
    r.commit();
    const bad = [
      { homeFolders: [entry('<you>', `as in ${winHome(BSL, 'jdoe', '')}`)] },
      { numbers: [{ value: num(18, 1), why: `see ${home('home', 'jdoe')}` }] },
      { homeFolders: [entry(home('home', 'jdoe'))] },
      { homeFolders: [entry('j doe')] },
      { homeFolders: [entry('jdoe"')] },
      { homeFolders: [entry(`jdoe${BSL}`)] },
      { homeFolders: [entry(' ')] },
      { homeFolders: [{ value: 'jdoe' }] },
      { homeFolders: [{ why: 'x' }] },
      { homeFolders: {} },
    ];
    for (const allow of bad) {
      r.allowlist({ ...EMPTY, ...allow });
      const s = r.sweep('--all');
      assertNoLeak(assert, s.out, NAMES);
      assert.equal(s.code, 2, s.out);
      assert.ok(!hasStackTrace(s.out), s.out);
    }
    r.allowlist({ ...EMPTY, homeFolders: [entry('<you>', `as in ${winHome(BSL, '<you>', '')}`)] }); // control: a word it allows
    assert.equal(r.sweep('--all').code, 0);
    r.allowlist({ ...EMPTY, homeFolders: [entry(' jdoe ')] }); // control: trimmed, so a valid segment
    assert.equal(r.sweep('--all').code, 0);
  });
});

describe('outside a git checkout', () => {
  test('the sweep prints its skipped line and exits 0, without a stack trace', (t) => {
    const dir = tempDir(t, 'nogit');
    copyFromRepo(dir, SWEEP);
    write(dir, ALLOWLIST, JSON.stringify(EMPTY));
    for (const env of [{ TPG_OLD_REPO: undefined }, { TPG_OLD_REPO: dir }, { TPG_OLD_REPO: join(dir, 'nothing') }]) {
      for (const args of [['--all'], ['--range', 'main..x'], []]) {
        const r = runNode(join(dir, SWEEP), args, { cwd: dir, env });
        assert.equal(r.code, 0, r.out);
        assert.match(r.stdout, /^check:privacy: skipped\. .+ isn't a git checkout, so there are no git objects to sweep\.\n$/);
        assert.equal(r.stderr, '');
        assert.ok(!hasStackTrace(r.out), r.out);
      }
    }
  });
});
