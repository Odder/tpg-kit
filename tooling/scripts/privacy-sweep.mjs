#!/usr/bin/env node
// check:privacy, the privacy sweep (docs/decisions.md, D18 and D77; orchestration.md, audit item 5).
//
//   node tooling/scripts/privacy-sweep.mjs                      everything (the same as --all)
//   node tooling/scripts/privacy-sweep.mjs --all                every object reachable from a ref,
//                                                               and every ref's name
//   node tooling/scripts/privacy-sweep.mjs --range main..task/T-NNN [--accept-allowlist-change]
//                                                               only what a branch introduced
//
// It looks for long numbers, the length and shapes of a Discord id, and for paths into a home
// folder, which is named after an account; not for names (D77). Real names live only in R2, never
// in git (D24), and a list of names to look for would be one more copy of them. So the sweep needs
// no old repo, no alias map and no private/: it runs every check the same way in every git
// checkout, CI, a fresh clone and a fork included. TPG_OLD_REPO means nothing to it.
//
// It reads every object `git rev-list --objects` lists:
//   - each blob's content (how it's decoded: "Blobs" below);
//   - each commit's and annotated tag's message, with author and committer, but not the tree and
//     parent hashes;
//   - the name of every entry in every tree, so a file named after an id is caught even when
//     its content is a clean blob that's already there (rev-list prints one path per object, and
//     with --range it doesn't list a blob the base already has);
//   - the path rev-list prints for each blob and tree;
//   - with --all, the name of every branch, tag and other ref (`git for-each-ref`).
// In them it looks for long numbers: a run of 17 to 20 digits (the length of a Discord id), on its
// own, in quotes, in a URL path or JSON, in a mention (`<@<id>>`, `<#<id>>`), before or after a full
// stop, comma or bracket, and with a letter prefix or suffix (`<id>n`, `<id>L`, `<id>u64`, `<id>px`,
// `uid<id>`, `0x<id>`). In plain text (every reading but the UTF-16 ones, below) that's all, as
// main's sweep counts them: `members.0.<id>`, `v2.<id>.json` and a decimal's 17-digit fraction all
// count. Not when it sits inside a token that really is hex (only [0-9a-fA-F], at least HEX_MIN
// long, with a letter a-f) or base64 (letters and digits, both cases, and BASE64_MIX changes
// between lower case, upper case and digits outside the run, which makes it 24 or longer). Digits
// with only "/" or "+" around them are a number: in base64 that's rare, and in a URL path it's
// what an id looks like. In UTF-16 readings, one more case is let through: a run that some UTF-16
// reading holds as a decimal's fractional part (right after "<digits>.", the digits after neither
// a "." nor a letter: `0.<run>`, `-12.<run>`; a character above U+00FF there may be a seam, below,
// and isn't taken for a letter), when every UTF-16 reading that finds it has it right after a "."
// and no plain reading finds it. A UTF-16 reading from the other byte merges the digit before the
// "." into the character before it, so a decimal PowerShell wrote would otherwise read as
// `.<id>`. It merges a letter the same way, so in UTF-16LE (what PowerShell writes) `v2.<run>` is
// let through too where its `v` is the first character of the UTF-16 text (after a BOM, at the
// start of a file or of a `>>` append) or follows a character above U+00FF: that reading then has
// the digits at its start or after a character above U+00FF (D33's variant D, a known limit
// below). Anywhere else `v2.<run>` counts (`x\nv2.<run>`, `see v2.<run>`, and `ver2.<run>` at the
// start too), and `members.0.<run>` always does.
// Every run found counts, minus what tooling/privacy-allowlist.json allows. Adding to the
// allowlist needs the orchestrator's sign-off, recorded in the task log (D18).
//
// Home folders. In the same texts (every reading of every blob, the messages, entry names, paths
// and ref names, and the allowlist's whys) it looks for a path into a home folder, since a home
// folder is named after its account: a separator, then Users (Windows, on any drive, and macOS)
// or home (Linux), a separator and the folder's name; or root (the root user's home folder) with
// a separator after it. Any case. A separator is a run of slashes and
// backslashes, so escaped ones count too: \/ in JSON or JS, a backslash doubled or more in a JSON
// or JS string, and one written as an escape (\u005c, &#92;) in the reading with escapes decoded.
// The name is the segment after the separator, up to the next separator, white space, control
// character, quote or backtick. It needs no separator after it (a home folder at the end of a
// string, or one whose name goes on after a space, counts), and a segment with no letter or digit
// in it is no name (`C:\Users\` on its own, `/home/…/`). A name counts unless it starts with a
// word the allowlist's homeFolders lists and what follows the word holds no letter or digit (a
// full stop or a bracket may follow it); root's name is root. Words and names are compared as
// written, case included. A hit counts the distinct places, each a line (in the reading that found
// it; for a blob, a commit or a tag, as `git cat-file -p <oid>` shows it) and a shape (C:\Users,
// /Users, /home, /root), and shows the first five; never the name. A blob's long numbers and home
// folder paths share its line. The pattern is HOME_PATH, which the build output's checks (D36)
// read from this file: one pattern for both.
//
// Blobs. Every blob is read as UTF-8, invalid bytes replaced, as `git show` gives it, and other
// readings are added on top, never instead, so nothing an earlier reading caught is lost. A blob
// needn't be in one encoding: PowerShell 5.1's `>>` appends UTF-16LE without a BOM to a UTF-8
// file, and a binary holds UTF-16 strings among other bytes.
//   - A UTF-16 byte order mark at the start (PowerShell's Out-File writes UTF-16LE with one):
//     also read as UTF-16 after it.
//   - A NUL byte anywhere: the blob is cut into regions and each is read on its own. A UTF-16
//     region is a run of 2-byte units, at one parity (from an even or an odd byte) and in one byte
//     order, that holds a unit from U+0001 to U+00FF (a NUL high byte: what UTF-16 text shows) and
//     ends at a U+0000 unit or an end of the blob. It runs on through units above U+00FF, because
//     text above U+00FF (Cyrillic or CJK) has no NUL to show where it stops. Each region is
//     decoded from its own first byte, LE and BE, at both parities. The runs of bytes with no NUL
//     need no reading of their own: UTF-8, Latin-1 and Windows-1252 all start afresh after a NUL,
//     so the whole-blob readings decode each one on its own. The whole blob is also read as
//     UTF-16LE and as UTF-16BE, each from byte 0 and from byte 1.
//   - Where UTF-16 meets other bytes, the seam can't always be found from the bytes: next to text
//     above U+00FF no NUL marks it, and two bytes of whatever is beside the UTF-16 pair up into a
//     unit that is a letter above U+00FF too, as often as not (".\n" reads as U+0A2E, two ASCII
//     letters as CJK). Every unit above U+00FF there is a possible seam. So in the UTF-16 readings
//     of a blob with a NUL byte, a character above U+00FF before a decimal's digits isn't taken for
//     a letter (the decimal rule, above).
//   - Not valid UTF-8 (a NUL byte counts as not valid): also read as Latin-1 and as Windows-1252.
//   - JSON/JS escapes (\uXXXX, \u{X...}, \xHH, however many backslashes come first, as JSON
//     inside JSON doubles them) or HTML/XML &#NNN; and &#xHH; references (&amp;#NNN; too): every
//     reading that has some is also read with them decoded, a few rounds deep. PowerShell 5.1's
//     ConvertTo-Json writes ' and the like, and Out-File writes that as UTF-16. An escape that
//     ends in digits runs on into an id right after it (`\u0027<id>\u0027` is how ConvertTo-Json
//     writes '<id>'), so there the id stands on its own only once decoded.
//   - PowerShell 5.1's code page mix-ups: Get-Content reads UTF-8 without a BOM as Windows-1252,
//     and a native command's output (`git ... > out.txt`, `node ... > out.txt`) as the console's
//     code page, 437 (US) or 850 (Western Europe), so what it then writes holds the wrong
//     characters for every non-ASCII letter. The UTF-8 reading, the BOM reading and the region
//     readings, and their escape-decoded forms, that hold characters one of those code pages has
//     above 0x7F are also read with the mix-up undone: written back in that code page, the bytes
//     read as UTF-8 (a character the code page hasn't got stays as it is). Not for blobs with a
//     binary file extension. Commit and tag messages and tree entry names get the same.
// Numbers are looked for in every reading, binary blobs included: 17 ASCII digits in a row hardly
// ever happen by chance in binary data, so a run there is text (a PDF, an EXIF field, a database
// page). The summary counts the blobs read in each of these extra ways, and the binary ones (a NUL
// byte, or a binary file extension and not valid UTF-8: BINARY_EXTENSIONS).
// Digits are ASCII, and Latin-1, Windows-1252 and an undone mix-up leave every ASCII character
// where it was (the UTF-8 reading replaces invalid bytes, never the ASCII after them). So for long
// numbers the Latin-1, Windows-1252 and mix-up readings find no run that the reading they come
// from doesn't: they were built for names, and they're kept, for now, so that every encoding the
// sweep has read is still read.
//
// The allowlist: { numbers, numbersInPaths, homeFolders }, each a list of entries.
//   - numbers: [{ value, why }]: long numbers allowed anywhere (the synthetic fixture ids).
//   - homeFolders: [{ value, why }], optional: the words a home folder's name may be ("Home
//     folders", above): the placeholders docs write for the reader's own, and CI's runner. A value
//     is one path segment (no white space, control character, quote, backtick, slash or
//     backslash), and it's never printed: it could be a name.
//   - numbersInPaths: [{ "path": "<exact path>", "max": <1-20>, "why": "…" }], optional. Up to
//     `max` distinct long numbers are allowed in the file at exactly that path, and nowhere else,
//     with no values in the allowlist (D18: the public infrastructure ids). A blob's numbers are
//     allowed only if EVERY path the blob sits at allows them, so a verbatim copy of the file
//     elsewhere is caught even though it's the same blob. With --range, when either allowlist has
//     such entries, the sweep also walks the trees the base already has that the range places (a
//     copied or moved directory reuses its tree object) and re-reads every blob that has ever sat
//     at one of those paths wherever the range places it. An entry's path must be a file: one that
//     is a folder or a submodule where the sweep looks is invalid (exit 2). A known limit: a max
//     counts distinct numbers, never which, so one id swapped for another keeps the count and
//     passes (the allowlist holds no values). --range prints "allowed file changed: <path>:
//     numbers N → N" for any change to such a file: a reviewer reads that file's diff.
//   Other keys aren't read: the `names` and `namesInPaths` lists of allowlists from before D77
//   among them, so a --range from such a base still works.
// Every "why" is scanned like everything else. One that holds a long number or a home folder path
// is withheld ("(why withheld: it contains a match)") and the entry is invalid (exit 2): a "why"
// says why, it never repeats the value. A file that isn't valid JSON is reported by position only, never with the
// parser's message, which quotes the file.
//
// Which allowlist: --all reads the working tree's. --range reads the BASE commit's, so a branch
// can't allowlist its own hits. If the branch adds allowlist entries (of any kind, or raises a
// "max"), the sweep says so (each entry's "why", never its value) and exits 1, unless
// --accept-allowlist-change is passed: that's what the orchestrator runs once the sign-off is
// recorded, and then the branch's allowlist is used. A branch that only removes or rewords
// entries, or lowers a "max", uses its own, stricter, allowlist. Whys are checked against what the
// base's allowlist doesn't allow (--all: the working tree's).
//
// It prints only counts, object ids, paths, lines and shapes, never a matched value or a name. A
// path or ref name that itself matches is withheld too. Outside a git checkout, where there are no objects to sweep, it
// says it's skipped and exits 0.
//
// Known limits: what it can't see, so nobody assumes otherwise. The sweep defends against
// accidents, Windows' usual ones included; deliberately crafted evasion is out of scope (D26).
//   - Names: it doesn't look for them (D77).
//   - An id split across lines or by spaces, dashes or other separators, written with other
//     digits (full-width, Arabic-Indic), or glued to more digits (a run over 20 isn't one; in a
//     binary, bytes next to a UTF-16 id can pair up into digits, as in text).
//   - An id that its context hides: in UTF-16 only, an id right after a decimal point (` 0.<id>`,
//     `=12.<id>`), or after `v2.` where variant D (below) says; a long camelCase identifier glued
//     to an id can pass for base64 (6 case changes, 24 characters); and an id glued to hex letters
//     so that the word is all hex and 32 or longer passes for hex.
//   - An id that's encoded (base64, hex, URL-encoded, named HTML entities, &#NNN without its ";",
//     compressed: zip, xlsx, gzip, PNG image data, git packs inside the tree), or in a picture.
//   - UTF-32 (Out-File -Encoding utf32) and other encodings: in UTF-32 every digit stands between
//     NUL units, which no reading joins up.
//   - Three rarer mixes of encodings that PowerShell 5.1 makes, from the five listed in D33 (the
//     owner audits them by hand; (C) and (E) hid only letters, never digits):
//     (A) a `>>` append re-saved whole through `Get-Content | Out-File` or `>`: Get-Content reads
//         the file, which has no BOM, as ANSI, so the appended UTF-16's NUL bytes come back as
//         U+0000 characters, and Out-File writes each as a unit of its own: every character of
//         the append, an id's digits too, then stands between U+0000 units, which no reading
//         joins up.
//     (B) UTF-8 read with an explicitly wrong `-Encoding Unicode` and saved as UTF-8 (Out-File
//         -Encoding utf8, Set-Content -Encoding UTF8): every two bytes became one UTF-16 unit
//         (two ASCII digits, one CJK character), and no reading turns those back into bytes.
//         Saved as UTF-16 (Out-File), the bytes come back as they were and the id is caught.
//     (D) a UTF-16LE `<letter><digits>.<id>` whose letter starts the UTF-16 text or follows a
//         character above U+00FF (`v2.<id>`): the reading from the other byte loses the letter,
//         so the run passes for a decimal's fraction ("Long numbers", above).
//   - Home folders: a repository path that starts with a home or Users folder (no separator
//     before it); a separator spelt out, URL-encoded (%2F) or in an encoding the sweep doesn't read;
//     a home folder elsewhere (/var/lib, a Docker volume, a custom HOME); and, as for ids, what an
//     escape or a mix-up hides (above).
// And known false positives: in plain text, a decimal with 17 or more digits after its point (a
// float printed in full), as main's sweep flags it, and minified code's `.<17+ digits>`. For home
// folders, a folder named Users, home or root anywhere in a path, a relative one or a URL's
// (`pages/home/…`, `discord.com/api/users/…`): the sweep can't tell it from a home folder, so
// such a path is written another way or its word allowlisted. And an escaped first letter of an
// allowed word (\u0072unner) reads, before it's decoded, as a name after a backslash.
// Thresholds that change only the summary's counts, not what is read or found: utf16Pattern's,
// which decide whether a blob with a NUL byte is counted as UTF-16 or as binary.
//
// Exit codes: 0 clean (or skipped: not a git checkout), 1 something matched or the allowlist grew,
// 2 a usage or setup error, or an invalid allowlist.

import { execFileSync, spawn } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ALLOWLIST = 'tooling/privacy-allowlist.json';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
/** Is `dir` the root of a git checkout? A main checkout has a .git folder there, a worktree a .git file. */
const isGitCheckout = (dir) => existsSync(join(dir, '.git'));

function fail(message, code = 2) {
  console.error(`check:privacy: ${message}`);
  process.exit(code);
}

// --- arguments --------------------------------------------------------------------------------

const USAGE = 'usage: privacy-sweep.mjs [--all | --range <base>..<head> [--accept-allowlist-change]]';
const args = process.argv.slice(2);
let range = null; // { text, base, head }
let acceptChange = false;
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === '--all') continue;
  if (a === '--accept-allowlist-change') {
    acceptChange = true;
    continue;
  }
  if (a === '--help' || a === '-h') {
    console.log(USAGE);
    process.exit(0);
  }
  const text = a === '--range' ? args[++i] : a.startsWith('--range=') ? a.slice('--range='.length) : null;
  if (text === null) fail(`unknown argument ${JSON.stringify(a)}. ${USAGE}`);
  const m = text?.match(/^([^.\s][^\s]*?)\.\.([^.\s][^\s]*)$/);
  if (!m || text.includes('...')) fail(`--range needs <base>..<head>, got ${JSON.stringify(text ?? '')}`);
  range = { text, base: m[1], head: m[2] };
}
if (acceptChange && !range) fail('--accept-allowlist-change only applies to --range');
const mode = range ? { label: `--range ${range.text}`, revs: [range.head, `^${range.base}`] } : { label: '--all', revs: ['--all'] };

if (!isGitCheckout(repoRoot)) {
  console.log(`check:privacy: skipped. ${repoRoot} isn't a git checkout, so there are no git objects to sweep.`);
  process.exit(0);
}

// core.protectNTFS=false: Git for Windows otherwise refuses a tree whose entry name holds a
// backslash (rev-list stops with an error that quotes the name). The sweep only reads objects,
// and such a name, `C:\Users\…` among them, is one it must read.
const GIT = ['--no-optional-locks', '-c', 'core.protectNTFS=false'];
const git = (cwd, gitArgs) =>
  execFileSync('git', [...GIT, '-C', cwd, ...gitArgs], {
    encoding: 'utf8',
    maxBuffer: 1 << 28,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
/** git's own message, unless it holds something the sweep would report (a path it quotes, say). */
const gitMessage = (err) => {
  const text = String(err.stderr || err.message).trim();
  return trustedMatch(text) ? "(git's message withheld: it contains a match)" : text;
};

// --- JSON, reported by position only ----------------------------------------------------------

// Where JSON.parse gave up, found with a small validator of the same grammar: V8's messages quote
// the text around the error ("Unexpected token … "<snippet>" is not valid JSON"), and that text
// could be a value. Returns the offset of the first character that can't be valid, or -1.
const JSON_NUMBER = /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/y;
function jsonErrorOffset(text) {
  let i = 0;
  const stop = () => {
    throw i;
  };
  const ws = () => {
    while (i < text.length && ' \t\n\r'.includes(text[i])) i++;
  };
  const string = () => {
    i++; // the opening quote
    while (i < text.length) {
      const c = text.charCodeAt(i);
      if (c === 0x22) {
        i++;
        return;
      }
      if (c < 0x20) stop();
      if (c === 0x5c) {
        const e = text[i + 1];
        if (e !== undefined && '"\\/bfnrt'.includes(e)) i += 2;
        else if (e === 'u' && /^[0-9a-fA-F]{4}$/.test(text.slice(i + 2, i + 6))) i += 6;
        else {
          i++;
          stop();
        }
        continue;
      }
      i++;
    }
    stop();
  };
  const value = () => {
    ws();
    const c = text[i];
    if (c === '{' || c === '[') {
      const close = c === '{' ? '}' : ']';
      i++;
      ws();
      if (text[i] === close) {
        i++;
        return;
      }
      for (;;) {
        if (c === '{') {
          ws();
          if (text[i] !== '"') stop();
          string();
          ws();
          if (text[i] !== ':') stop();
          i++;
        }
        value();
        ws();
        if (text[i] === ',') {
          i++;
          continue;
        }
        if (text[i] === close) {
          i++;
          return;
        }
        stop();
      }
    }
    if (c === '"') return string();
    for (const literal of ['true', 'false', 'null']) {
      if (text.startsWith(literal, i)) {
        i += literal.length;
        return;
      }
    }
    JSON_NUMBER.lastIndex = i;
    const m = JSON_NUMBER.exec(text);
    if (m) {
      i += m[0].length;
      return;
    }
    stop();
  };
  try {
    value();
    ws();
    if (i < text.length) stop();
    return -1;
  } catch (at) {
    return typeof at === 'number' ? at : -1;
  }
}

function parseJson(text, where) {
  try {
    return JSON.parse(text);
  } catch {
    const at = jsonErrorOffset(text);
    let position = '';
    if (at >= 0) {
      const before = text.slice(0, at);
      const line = before.split('\n').length;
      const column = at - (before.lastIndexOf('\n') + 1) + 1;
      position = ` at line ${line}, column ${column} (character ${at})`;
    }
    fail(`${where} isn't valid JSON${position}. The parser's own message is withheld: it quotes the file.`);
  }
}

// --- letters (a BMP table, built once) --------------------------------------------------------

// Only the decimal rule asks whether a character is a letter (isDecimalPoint, below).
const BMP = 0x10000;
const LETTER = new Uint8Array(BMP);
const L_RE = /\p{L}/u;
for (let cu = 0; cu < BMP; cu++) {
  if (cu >= 0xd800 && cu <= 0xdfff) continue; // surrogate halves: see cpBefore
  if (L_RE.test(String.fromCharCode(cu))) LETTER[cu] = 1;
}
const isLetter = (cp) => (cp < BMP ? LETTER[cp] === 1 : L_RE.test(String.fromCodePoint(cp)));
// The code point that ends right before index i.
const cpBefore = (text, i) => {
  const lo = text.charCodeAt(i - 1);
  if (lo >= 0xdc00 && lo <= 0xdfff && i >= 2) {
    const hi = text.charCodeAt(i - 2);
    if (hi >= 0xd800 && hi <= 0xdbff) return (hi - 0xd800) * 0x400 + (lo - 0xdc00) + BMP;
  }
  return lo;
};

// --- matching long numbers --------------------------------------------------------------------

// A run of 17-20 ASCII digits with no digit next to it. It counts unless it sits inside a token
// that really is hex or base64 (or it's allowlisted; for what UTF-16 readings let through, see
// scan). Those are judged on the word around the run, the longest stretch of ASCII letters and
// digits: a run touching no letter is always a number, and so is one in a word that is neither.
// Base64 has no length of its own to meet: BASE64_MIX changes outside a run of 17 or more digits
// already need a word of 24 or more.
const NUMBER_RE = /(?<![0-9])[0-9]{17,20}(?![0-9])/g;
const HEX_MIN = 32; // an MD5 in hex; SHA-1 and git object ids are 40, SHA-256 64
const BASE64_MIX = 6; // case or digit changes outside the run: `userId`, `SteamID` have 1-2
const isAlnum = (c) => (c >= 0x30 && c <= 0x39) || (c >= 0x41 && c <= 0x5a) || (c >= 0x61 && c <= 0x7a);
const charClass = (c) => (c >= 0x61 ? 'l' : c >= 0x41 ? 'u' : 'd');
function insideHexOrBase64(text, start, end) {
  let ws = start;
  let we = end;
  while (ws > 0 && isAlnum(text.charCodeAt(ws - 1))) ws--;
  while (we < text.length && isAlnum(text.charCodeAt(we))) we++;
  if (ws === start && we === end) return false; // nothing touches it
  const word = text.slice(ws, we);
  if (word.length >= HEX_MIN && /^[0-9a-f]+$/i.test(word) && /[a-f]/i.test(word)) return true;
  if (!/[a-z]/.test(word) || !/[A-Z]/.test(word)) return false;
  let changes = 0;
  for (const part of [text.slice(ws, start), text.slice(end, we)]) {
    for (let i = 1; i < part.length; i++) {
      if (charClass(part.charCodeAt(i)) !== charClass(part.charCodeAt(i - 1))) changes++;
    }
  }
  return changes >= BASE64_MIX;
}
const isDigit = (c) => c >= 0x30 && c <= 0x39;
/**
 * Is the "." at `dot` a decimal point: digits right before it, and neither a "." nor a letter
 * before those? With `seams` (decodeBlob), a character above U+00FF there may be a seam, not a letter.
 */
function isDecimalPoint(text, dot, seams) {
  let i = dot;
  while (i > 0 && isDigit(text.charCodeAt(i - 1))) i--;
  if (i === dot) return false;
  if (i === 0) return true;
  const before = cpBefore(text, i);
  return before !== 0x2e && ((seams && before > 0xff) || !isLetter(before));
}
/**
 * The long numbers in a text, every one (`found`), and by what comes right before each time it
 * occurs: a decimal point (`decimal`), any other "." (`dotted`), or anything else (`bare`).
 */
const numberMatcher =
  (allowed) =>
  (text, seams = false) => {
    const found = new Set();
    const bare = new Set();
    const dotted = new Set();
    const decimal = new Set();
    for (const m of text.matchAll(NUMBER_RE)) {
      const start = m.index;
      if (allowed.has(m[0]) || insideHexOrBase64(text, start, start + m[0].length)) continue;
      found.add(m[0]);
      if (start === 0 || text.charCodeAt(start - 1) !== 0x2e) bare.add(m[0]);
      else if (isDecimalPoint(text, start - 1, seams)) decimal.add(m[0]);
      else dotted.add(m[0]);
    }
    return { found, bare, dotted, decimal };
  };

// --- matching home folder paths ---------------------------------------------------------------

// The header's "Home folders": a separator (from the first character of a run, so that a long run
// of them can't make the search quadratic), then Users or home (group 1), a separator and the name
// (group 2); or root (group 3), with a separator after it. Used with the flags 'giu'.
// tooling/vitest/home-paths.test-utils.ts reads this line for the build output's checks (D36), so
// it stays one String.raw literal on one line.
const HOME_PATH = String.raw`(?<![\\/])[\\/]+(?:(home|users)[\\/]+([^\s"'\x60\\/\p{Cc}]*)|(root)(?=[\\/]))`;
const HOME_RE = new RegExp(HOME_PATH, 'giu');
const HOME_SEGMENT = /^[^\s"'\x60\\/\p{Cc}]+$/u; // what a homeFolders value must be: one segment
const NAME_CHAR = /[\p{L}\p{N}]/u; // a name holds one: `C:\Users\` and `/home/…/` have no name
/** A home folder path's shape: `C:\Users`, `C:/Users`, `/Users`, `/home`, `\home`, `/root`. Never the name. */
function homeShape(text, m) {
  const drive = text.slice(Math.max(0, m.index - 2), m.index);
  const run = m[0].slice(0, m[0].search(/[^\\/]/));
  const folder = m[3] ? 'root' : m[1].toLowerCase() === 'users' ? 'Users' : 'home';
  return `${/^[a-z]:$/i.test(drive) ? drive.toUpperCase() : ''}${run.includes('/') ? '/' : '\\'}${folder}`;
}
/** Is a home folder's name allowed: it starts with one of `words`, and what follows holds no letter or digit? */
const homeAllowed = (name, words) => words.some((w) => name.startsWith(w) && !NAME_CHAR.test(name.slice(w.length)));
/** The home folder paths in a text whose name isn't allowed: [{ line, shape }]. */
const homeMatcher = (words) => (text) => {
  const found = [];
  let line = 1;
  let next = text.indexOf('\n'); // the line count is kept as the matches go: their indexes only grow
  for (const m of text.matchAll(HOME_RE)) {
    const name = m[3] ? 'root' : m[2];
    if (!NAME_CHAR.test(name) || homeAllowed(name, words)) continue;
    for (; next !== -1 && next < m.index; next = text.indexOf('\n', next + 1)) line++;
    found.push({ line, shape: homeShape(text, m) });
  }
  return found;
};

// --- decoding blobs ---------------------------------------------------------------------------

// Bytes 0x80-0x9F in Windows-1252 (the rest is Latin-1). The five unassigned bytes map to the C1
// control characters, as WHATWG's decoder does.
const CP1252 = [
  0x20ac, 0x81, 0x201a, 0x192, 0x201e, 0x2026, 0x2020, 0x2021, 0x2c6, 0x2030, 0x160, 0x2039, 0x152, 0x8d, 0x17d, 0x8f, 0x90, 0x2018, 0x2019, 0x201c, 0x201d,
  0x2022, 0x2013, 0x2014, 0x2dc, 0x2122, 0x161, 0x203a, 0x153, 0x9d, 0x17e, 0x178,
].map((cp) => String.fromCharCode(cp));
const windows1252 = (buf) => buf.toString('latin1').replace(/[\x80-\x9f]/g, (c) => CP1252[c.charCodeAt(0) - 0x80]);

const STRICT_UTF8 = new TextDecoder('utf-8', { fatal: true });
const strictUtf8 = (buf) => {
  try {
    return STRICT_UTF8.decode(buf);
  } catch {
    return null;
  }
};
/**
 * A short text (a message, an entry name): UTF-8, or, if it isn't valid UTF-8, both readings; and
 * the UTF-8 one with PowerShell's code page mix-ups undone, where that changes it.
 */
const textsOf = (buf) => {
  const utf8 = strictUtf8(buf);
  const texts = utf8 !== null ? [utf8] : [buf.toString('utf8'), buf.toString('latin1'), windows1252(buf)];
  for (const page of CODE_PAGES) {
    const undone = undoMixUp(texts[0], page);
    if (undone !== null) texts.push(undone);
  }
  return texts;
};

const utf16 = (buf, endian) => {
  const even = buf.subarray(0, buf.length - (buf.length % 2));
  return (endian === 'be' ? Buffer.from(even).swap16() : even).toString('utf16le');
};
// UTF-16 without a BOM: in mostly-ASCII text every other byte is NUL. This only decides how the
// summary counts a blob with a NUL byte (UTF-16 or binary), not how it's read.
function utf16Pattern(buf) {
  const sample = buf.subarray(0, Math.min(buf.length, 8192));
  const pairs = Math.floor(sample.length / 2);
  if (pairs === 0) return null;
  let evenNul = 0;
  let oddNul = 0;
  for (let i = 0; i + 1 < sample.length; i += 2) {
    if (sample[i] === 0) evenNul++;
    if (sample[i + 1] === 0) oddNul++;
  }
  if (oddNul >= pairs * 0.3 && evenNul <= pairs * 0.05) return 'le';
  if (evenNul >= pairs * 0.3 && oddNul <= pairs * 0.05) return 'be';
  return null;
}
// A blob's UTF-16 regions at one parity and byte order, as [start, end) byte offsets (the header's
// "Blobs"): the runs of units between two U+0000 units (or an end of the blob) that hold a unit
// from U+0001 to U+00FF.
function utf16Regions(buf, parity, order) {
  const regions = [];
  const units = (buf.length - parity) >> 1;
  let start = 0;
  let latin = false; // the run so far holds a unit from U+0001 to U+00FF
  for (let k = 0; k <= units; k++) {
    const i = parity + 2 * k;
    const unit = k === units ? 0 : order === 'le' ? buf[i] | (buf[i + 1] << 8) : (buf[i] << 8) | buf[i + 1];
    if (unit === 0) {
      if (latin) regions.push([parity + 2 * start, i]);
      start = k + 1;
      latin = false;
    } else if (unit <= 0xff) latin = true;
  }
  return regions;
}

// PowerShell 5.1's code page mix-ups (the header's "Blobs"): the characters Windows decodes bytes
// 0x80-0xFF to in Windows-1252, code page 437 and code page 850, each mapped back to its byte
// (0: not in the code page).
const pageOf = (codePoints) => {
  const page = new Uint8Array(BMP);
  codePoints.forEach((cp, i) => {
    page[cp] = 0x80 + i;
  });
  return page;
};
const hexes = (s) =>
  s
    .trim()
    .split(/\s+/)
    .map((h) => Number.parseInt(h, 16));
const CODE_PAGES = [
  pageOf([...CP1252.map((c) => c.charCodeAt(0)), ...Array.from({ length: 0x60 }, (_, i) => 0xa0 + i)]),
  pageOf(
    hexes(`
      c7 fc e9 e2 e4 e0 e5 e7 ea eb e8 ef ee ec c4 c5 c9 e6 c6 f4 f6 f2 fb f9 ff d6 dc a2 a3 a5 20a7 192
      e1 ed f3 fa f1 d1 aa ba bf 2310 ac bd bc a1 ab bb 2591 2592 2593 2502 2524 2561 2562 2556 2555 2563 2551 2557 255d 255c 255b 2510
      2514 2534 252c 251c 2500 253c 255e 255f 255a 2554 2569 2566 2560 2550 256c 2567 2568 2564 2565 2559 2558 2552 2553 256b 256a 2518 250c 2588 2584 258c 2590 2580
      3b1 df 393 3c0 3a3 3c3 b5 3c4 3a6 398 3a9 3b4 221e 3c6 3b5 2229 2261 b1 2265 2264 2320 2321 f7 2248 b0 2219 b7 221a 207f b2 25a0 a0`),
  ),
  pageOf(
    hexes(`
      c7 fc e9 e2 e4 e0 e5 e7 ea eb e8 ef ee ec c4 c5 c9 e6 c6 f4 f6 f2 fb f9 ff d6 dc f8 a3 d8 d7 192
      e1 ed f3 fa f1 d1 aa ba bf ae ac bd bc a1 ab bb 2591 2592 2593 2502 2524 c1 c2 c0 a9 2563 2551 2557 255d a2 a5 2510
      2514 2534 252c 251c 2500 253c e3 c3 255a 2554 2569 2566 2560 2550 256c a4 f0 d0 ca cb c8 131 cd ce cf 2518 250c 2588 2584 a6 cc 2580
      d3 df d4 d2 f5 d5 b5 fe de da db d9 fd dd af b4 ad b1 2017 be b6 a7 f7 b8 b0 a8 b7 b9 b3 b2 25a0 a0`),
  ),
];
/**
 * `text` written back in a code page and read as UTF-8, or null when there's no mix-up to undo:
 * no character of the code page's upper half followed by another that together start a UTF-8
 * sequence (a lead byte 0xC2-0xF4, then a continuation byte 0x80-0xBF). Every non-ASCII letter
 * a mix-up garbles leaves such a pair; a real é or ├ on its own doesn't.
 */
function undoMixUp(text, page) {
  let from = -1;
  for (let i = 0; i + 1 < text.length; i++) {
    const lead = page[text.charCodeAt(i)];
    const next = page[text.charCodeAt(i + 1)];
    if (lead >= 0xc2 && lead <= 0xf4 && next >= 0x80 && next <= 0xbf) {
      from = i;
      break;
    }
  }
  if (from < 0) return null;
  const bytes = Buffer.allocUnsafe(text.length * 3);
  let n = bytes.write(text.slice(0, from), 0, 'utf8'); // the text before the first such pair stays as it is
  for (let i = from; i < text.length; i++) {
    const c = text.charCodeAt(i);
    const b = page[c];
    if (b !== 0) bytes[n++] = b;
    else if (c < 0x80) bytes[n++] = c;
    else if (c >= 0xd800 && c <= 0xdbff && i + 1 < text.length) {
      n += bytes.write(text.slice(i, i + 2), n, 'utf8'); // a surrogate pair, as one character
      i++;
    } else n += bytes.write(text[i], n, 'utf8'); // a character the code page hasn't got stays as it is
  }
  return bytes.toString('utf8', 0, n);
}

// Geodata is here too (shapefile parts, FlatGeobuf, PMTiles and MBTiles, GeoPackage, Parquet and
// Arrow, vector tiles, Geobuf): a large binary read with the mix-ups undone took 4 times as long
// (20 MB of random bytes: 38 s as .dat, 9 s as .fgb), and binary data holds no PowerShell mix-up
// to undo. A shapefile's .prj and .cpg are a few bytes of text that come with it.
const BINARY_EXTENSIONS = new Set(
  (
    'png jpg jpeg gif webp avif heic heif bmp ico icns tif tiff psd ' +
    'woff woff2 ttf otf eot ' +
    'zip gz tgz bz2 xz zst br 7z rar tar jar ' +
    'mp3 mp4 m4a mov webm wav ogg flac avi mkv ' +
    'wasm pbf mvt bin pdf sqlite db exe dll so dylib node class ' +
    'shp shx dbf prj cpg fgb pmtiles mbtiles gpkg parquet arrow geobuf'
  ).split(' '),
);
const extensionOf = (path) => {
  const base = path ? path.slice(path.lastIndexOf('/') + 1) : '';
  const dot = base.lastIndexOf('.');
  return dot > 0 ? base.slice(dot + 1).toLowerCase() : '';
};

// JSON/JS escapes (u + 4 hex digits, u{...}, x + 2 hex digits) after one backslash or more (JSON
// inside JSON doubles them), and HTML/XML &#NNN; and &#xHH; references (also as &amp;#NNN;).
const ESCAPE = /\\+u([0-9a-fA-F]{4})|\\+u\{([0-9a-fA-F]{1,6})\}|\\+x([0-9a-fA-F]{2})|&(?:amp;)*#([0-9]{1,7});|&(?:amp;)*#[xX]([0-9a-fA-F]{1,6});/g;
const HAS_ESCAPE = /\\[ux][0-9a-fA-F{]|&(?:amp;)*#[0-9xX]/;
const ESCAPE_ROUNDS = 3; // an escaped backslash can make another escape; a few rounds untangle it
/** The text with its escapes decoded, or null if it has none. */
function unescaped(text) {
  if (!HAS_ESCAPE.test(text)) return null;
  let out = text;
  for (let round = 0; round < ESCAPE_ROUNDS; round++) {
    const next = out.replace(ESCAPE, (m, u4, braced, x2, dec, hex) => {
      if (u4 || x2) return String.fromCharCode(Number.parseInt(u4 ?? x2, 16)); // a surrogate pair decodes as two
      const cp = Number.parseInt(braced ?? dec ?? hex, braced || hex ? 16 : 10);
      return cp <= 0x10ffff ? String.fromCodePoint(cp) : m;
    });
    if (next === out) break;
    out = next;
  }
  return out === text ? null : out;
}

/**
 * Every reading of a blob (the header's "Blobs"), each { text, utf16, seams } and each scanned for
 * long numbers: UTF-8 (invalid bytes replaced) always; UTF-16 after a BOM; with a NUL byte
 * anywhere, the whole blob as UTF-16LE and UTF-16BE from byte 0 and from byte 1, and its UTF-16
 * regions, each on its own; Latin-1 and Windows-1252 unless it's valid UTF-8; every one of those
 * with its escapes decoded, if it has any; and the UTF-8, BOM and region readings (escapes
 * decoded or not) with PowerShell's code page mix-ups undone, unless the file extension is a
 * binary one. `utf16` marks the UTF-16 readings and what's derived from them (scan's number
 * rules), `seams` those where a character above U+00FF may be a seam (the decimal rule).
 * @returns {{ kind: 'utf8' | 'utf16' | 'legacy' | 'binary', nul: boolean, regions: number, escapes: boolean, mixUps: boolean, readings: { text: string, utf16: boolean, seams: boolean }[] }}
 */
function decodeBlob(body, path) {
  const readings = [];
  const add = (text, utf16, seams, undo) => readings.push({ text, utf16, seams, undo });
  add(body.toString('utf8'), false, false, true);
  const hasNul = body.indexOf(0) !== -1;
  const valid = !hasNul && strictUtf8(body) !== null;
  let bom = null;
  if (body[0] === 0xff && body[1] === 0xfe) bom = 'le';
  else if (body[0] === 0xfe && body[1] === 0xff) bom = 'be';
  // The BOM reading's flags stay as they are, though with a NUL byte the reading looks redundant:
  // its own scan is that of the whole-blob reading from byte 0 in the same byte order (the same
  // text after U+FEFF, which no rule reads differently from the start of a text). Its undone forms
  // aren't redundant: the whole-blob readings aren't undone, and the region readings leave out a
  // run with no unit up to U+00FF, which text mixed up through code page 437 can be (much of
  // lower-case Cyrillic comes out as box drawing). So it's undone with a NUL byte too, and its
  // seams follow the rule for every UTF-16 reading (on with a NUL byte), since what those undone
  // forms hold can be next to a character above U+00FF. Without a NUL byte it's the only UTF-16
  // reading, has no seams, and is the only one that can undo a mix-up written as UTF-16.
  if (bom) add(utf16(body.subarray(2), bom), true, hasNul, true);
  let regions = 0;
  if (hasNul) {
    for (const parity of [0, 1]) {
      for (const order of ['le', 'be']) {
        add(utf16(body.subarray(parity), order), true, true, false);
        const found = utf16Regions(body, parity, order);
        regions += found.length;
        if (found.length) add(found.map(([s, e]) => utf16(body.subarray(s, e), order)).join('\n'), true, true, true);
      }
    }
  }
  if (!valid) {
    add(body.toString('latin1'), false, false, false);
    add(windows1252(body), false, false, false);
  }
  let escapes = false;
  for (const r of [...readings]) {
    const decoded = unescaped(r.text);
    if (decoded !== null) {
      add(decoded, r.utf16, r.seams, r.undo);
      escapes = true;
    }
  }
  let mixUps = false;
  if (!BINARY_EXTENSIONS.has(extensionOf(path))) {
    for (const r of [...readings]) {
      if (!r.undo) continue;
      for (const page of CODE_PAGES) {
        const undone = undoMixUp(r.text, page);
        if (undone !== null) {
          add(undone, r.utf16, r.seams, false);
          mixUps = true;
        }
      }
    }
  }
  const utf16ish = bom || (hasNul && utf16Pattern(body));
  const kind = utf16ish ? 'utf16' : valid ? 'utf8' : hasNul || BINARY_EXTENSIONS.has(extensionOf(path)) ? 'binary' : 'legacy';
  // The same text read the same way is scanned once.
  const seen = new Map();
  const unique = readings.filter((r) => {
    const how = `${r.utf16}${r.seams}`;
    const texts = seen.get(how) ?? new Set();
    seen.set(how, texts);
    if (texts.has(r.text)) return false;
    texts.add(r.text);
    return true;
  });
  return { kind, nul: hasNul, regions, escapes, mixUps, readings: unique };
}

// --- the allowlist ----------------------------------------------------------------------------

const NUMBER = /^\d{17,20}$/; // a value the sweep would ever match
const IN_PATHS_KEYS = new Set(['path', 'max', 'why']); // a numbersInPaths entry's keys: no values (D18)
const MAX_NUMBERS = 20; // the highest "max" numbersInPaths takes
// An exact repository path: relative, "/"-separated, no "." or ".." segments, no glob characters.
const isExactPath = (p) => /^[^\\*?[\]]+$/.test(p) && p.split('/').every((seg) => seg !== '' && seg !== '.' && seg !== '..');

/**
 * { numbers: [{ value, why, at }], numbersInPaths: [{ path, max, why, at }], homeFolders: [{ value,
 * why, at }] }: values and whys trimmed. Other keys aren't read (the header's "The allowlist").
 * Whys are checked later.
 */
function parseAllowlist(text, where) {
  const json = parseJson(text, where);
  if (!json || typeof json !== 'object' || Array.isArray(json)) fail(`${where}: must be a JSON object`);
  if (!Array.isArray(json.numbers)) fail(`${where}: "numbers" must be an array`);
  const numbers = json.numbers.map((e, i) => {
    const at = `${where}: numbers[${i}]`;
    if (!e || typeof e.value !== 'string' || !e.value.trim()) fail(`${at} needs a "value"`);
    if (typeof e.why !== 'string' || !e.why.trim()) fail(`${at} needs a "why"`);
    const value = e.value.trim();
    if (!NUMBER.test(value)) fail(`${at}: the value isn't one the sweep would ever match`);
    return { value, why: e.why.trim(), at };
  });
  const list = json.numbersInPaths ?? [];
  if (!Array.isArray(list)) fail(`${where}: "numbersInPaths" must be an array`);
  const seen = new Set();
  const numbersInPaths = list.map((e, i) => {
    const at = `${where}: numbersInPaths[${i}]`;
    if (!e || typeof e !== 'object' || Array.isArray(e)) fail(`${at} must be an object`);
    const extra = Object.keys(e).filter((k) => !IN_PATHS_KEYS.has(k));
    if (extra.length) {
      fail(`${at} may only have ${[...IN_PATHS_KEYS].map((k) => `"${k}"`).join(', ')} (no values), it also has ${extra.length} other key(s)`);
    }
    if (typeof e.path !== 'string' || !isExactPath(e.path)) {
      fail(`${at} needs a "path": one exact repository path ("apps/x/file.ts"), no globs, no leading "/" or "./"`);
    }
    if (seen.has(e.path)) fail(`${at}: its path is in numbersInPaths twice`);
    seen.add(e.path);
    if (!Number.isInteger(e.max) || e.max < 1 || e.max > MAX_NUMBERS) fail(`${at} needs a "max": a whole number from 1 to ${MAX_NUMBERS}`);
    if (typeof e.why !== 'string' || !e.why.trim()) fail(`${at} needs a "why"`);
    return { path: e.path, max: e.max, why: e.why.trim(), at };
  });
  const homes = json.homeFolders ?? [];
  if (!Array.isArray(homes)) fail(`${where}: "homeFolders" must be an array`);
  const homeFolders = homes.map((e, i) => {
    const at = `${where}: homeFolders[${i}]`;
    if (!e || typeof e.value !== 'string' || !e.value.trim()) fail(`${at} needs a "value"`);
    if (typeof e.why !== 'string' || !e.why.trim()) fail(`${at} needs a "why"`);
    const value = e.value.trim();
    if (!HOME_SEGMENT.test(value)) fail(`${at}: the value isn't one path segment (no white space, control character, quote, backtick, slash or backslash)`);
    return { value, why: e.why.trim(), at };
  });
  return { numbers, numbersInPaths, homeFolders };
}

// The allowlist as a commit has it, or null if that commit has none.
function allowlistAt(rev) {
  try {
    return git(repoRoot, ['show', `${rev}:${ALLOWLIST}`]);
  } catch {
    return null;
  }
}

function verifyCommit(rev) {
  try {
    git(repoRoot, ['rev-parse', '--verify', '--quiet', `${rev}^{commit}`]);
  } catch {
    fail(`--range: ${JSON.stringify(rev)} isn't a commit here`);
  }
}

const NONE = { numbers: [], numbersInPaths: [], homeFolders: [] };
let allow; // the allowlist this run uses
let allowFrom;
let trusted; // the allowlist whys are checked against: the base's (--range) or the working tree's
let grew = false; // the range adds allowlist entries, not accepted
const parsed = []; // every allowlist read, for the why check
let base = null;
let head = null;
let baseHadNone = false;

if (!range) {
  let text;
  try {
    text = readFileSync(join(repoRoot, ALLOWLIST), 'utf8');
  } catch (err) {
    fail(`can't read ${ALLOWLIST}: ${err.message}`);
  }
  allow = parseAllowlist(text, ALLOWLIST);
  trusted = allow;
  allowFrom = 'the working tree';
  parsed.push(allow);
} else {
  verifyCommit(range.base);
  verifyCommit(range.head);
  const baseText = allowlistAt(range.base);
  const headText = allowlistAt(range.head);
  baseHadNone = baseText === null;
  base = baseText === null ? NONE : parseAllowlist(baseText, `${range.base}:${ALLOWLIST}`);
  head = headText === null ? NONE : parseAllowlist(headText, `${range.head}:${ALLOWLIST}`);
  trusted = base;
  parsed.push(base, head);
}

// Whys never hold a match.
const whyNumbers = numberMatcher(new Set(trusted.numbers.map((e) => e.value)));
const whyHome = homeMatcher(trusted.homeFolders.map((e) => e.value));
const trustedMatch = (text) => whyNumbers(text).found.size > 0 || whyHome(text).length > 0;
const badWhys = new Set(); // the entries, by identity
for (const list of parsed) {
  for (const entry of [...list.numbers, ...list.numbersInPaths, ...list.homeFolders]) {
    if (trustedMatch(entry.why)) badWhys.add(entry);
  }
}
const WITHHELD_WHY = '(why withheld: it contains a match)';
const showWhy = (entry) => (badWhys.has(entry) ? WITHHELD_WHY : `why: ${JSON.stringify(entry.why)}`);
// A path-scoped change names its file, which is what the sign-off is about, unless the path matches.
// Paths are printed with their control characters escaped (a newline as \n), so a crafted file
// name can't pass for another line of the report: C0 and C1 controls, the line and paragraph
// separators, and every format character (\p{Cf}: the bidi overrides and isolates, zero-width
// characters, the BOM, tags).
// (A loop, not a regular expression with ranges: Biome rightly flags control characters in one.)
const FORMAT_CHAR = /\p{Cf}/u;
const escapeControls = (s) => {
  let out = '';
  for (const ch of s) {
    const c = ch.codePointAt(0);
    const control = c < 0x20 || (c >= 0x7f && c <= 0x9f) || c === 0x2028 || c === 0x2029 || FORMAT_CHAR.test(ch);
    if (!control) out += ch;
    else if (c === 0x0a) out += '\\n';
    else if (c === 0x0d) out += '\\r';
    else if (c === 0x09) out += '\\t';
    else if (c > 0xffff) out += `\\u{${c.toString(16)}}`;
    else out += `\\u${c.toString(16).padStart(4, '0')}`;
  }
  return out;
};
const showPath = (p) => (trustedMatch(p) ? '(path withheld: it contains a match)' : escapeControls(p));

if (range) {
  const added = [];
  const removed = [];
  const reworded = [];
  {
    const before = new Map(base.numbers.map((e) => [e.value, e]));
    const after = new Map(head.numbers.map((e) => [e.value, e]));
    for (const [value, e] of after) {
      if (!before.has(value)) added.push(`a numbers entry, ${showWhy(e)}`);
      else if (before.get(value).why !== e.why) reworded.push(`a numbers entry, now ${showWhy(e)}`);
    }
    for (const [value, e] of before) if (!after.has(value)) removed.push(`a numbers entry, ${showWhy(e)}`);
  }
  {
    const before = new Map(base.numbersInPaths.map((e) => [e.path, e]));
    const after = new Map(head.numbersInPaths.map((e) => [e.path, e]));
    for (const [path, e] of after) {
      const was = before.get(path);
      const it = `a numbersInPaths entry for ${showPath(path)}`;
      if (!was) added.push(`${it} (max ${e.max}), ${showWhy(e)}`);
      else if (e.max > was.max) added.push(`${it}: max raised from ${was.max} to ${e.max}, ${showWhy(e)}`);
      else if (e.max < was.max) reworded.push(`${it}: max lowered from ${was.max} to ${e.max}, ${showWhy(e)}`);
      else if (e.why !== was.why) reworded.push(`${it}, now ${showWhy(e)}`);
    }
    for (const [path, e] of before) if (!after.has(path)) removed.push(`a numbersInPaths entry for ${showPath(path)}, ${showWhy(e)}`);
  }
  {
    const before = new Map(base.homeFolders.map((e) => [e.value, e]));
    const after = new Map(head.homeFolders.map((e) => [e.value, e]));
    for (const [value, e] of after) {
      if (!before.has(value)) added.push(`a homeFolders entry, ${showWhy(e)}`);
      else if (before.get(value).why !== e.why) reworded.push(`a homeFolders entry, now ${showWhy(e)}`);
    }
    for (const [value, e] of before) if (!after.has(value)) removed.push(`a homeFolders entry, ${showWhy(e)}`);
  }
  if (added.length || removed.length || reworded.length) {
    console.error(
      `check:privacy: this range changes ${ALLOWLIST}${baseHadNone ? ' (the base has none)' : ''}: ` +
        `${added.length} entr${added.length === 1 ? 'y' : 'ies'} added or raised, ${removed.length} removed, ${reworded.length} reworded or lowered.`,
    );
    for (const l of added) console.error(`  + ${l}`);
    for (const l of removed) console.error(`  - ${l}`);
    for (const l of reworded) console.error(`  ~ ${l}`);
  }
  if (added.length === 0) {
    allow = head; // the same as the base's, or stricter
    allowFrom = range.head;
  } else if (acceptChange) {
    allow = head;
    allowFrom = `${range.head}, with its additions accepted (--accept-allowlist-change)`;
  } else {
    allow = base;
    allowFrom = `${range.base}, the base`;
    grew = true;
  }
}

if (badWhys.size) {
  for (const entry of badWhys) console.error(`check:privacy: ${entry.at}: ${WITHHELD_WHY}. A "why" says why, it never repeats the value.`);
  fail(`${badWhys.size} allowlist entr${badWhys.size === 1 ? 'y is' : 'ies are'} invalid.`);
}

// numbersInPaths names files. An entry whose path is a folder or a submodule
// where the sweep looks (--range: the base and the head; --all: HEAD and the working tree) is
// invalid, rather than something to trip over later.
/** 'tree' or 'commit' (a submodule) if `path` is one at `rev`, else null (a file, or nothing). */
function notAFileAt(rev, path) {
  let out;
  try {
    out = git(repoRoot, ['--literal-pathspecs', 'ls-tree', '-z', rev, '--', path]);
  } catch {
    return null; // no such commit (an empty repo has no HEAD)
  }
  for (const record of out.split('\0')) {
    const m = record.match(/^\d+ (\w+) [0-9a-f]+\t([\s\S]*)$/);
    if (m && m[2] === path && m[1] !== 'blob') return m[1];
  }
  return null;
}
{
  const checks = range
    ? [
        [base, range.base],
        [head, range.head],
      ]
    : [[allow, 'HEAD']];
  for (const [list, rev] of checks) {
    for (const entry of list.numbersInPaths) {
      const kind = notAFileAt(rev, entry.path);
      const inTree = !range && existsSync(join(repoRoot, entry.path)) && statSync(join(repoRoot, entry.path)).isDirectory();
      if (kind || inTree) {
        const what = kind === 'commit' ? 'a submodule' : 'a folder';
        fail(`${entry.at}: its path is ${what} ${kind ? `at ${rev}` : 'in the working tree'}, not a file. numbersInPaths names files.`);
      }
    }
  }
}

const allowedNumbers = new Set(allow.numbers.map((e) => e.value));
const numbersIn = new Map(allow.numbersInPaths.map((e) => [e.path, e]));

const findNumbers = numberMatcher(allowedNumbers);
/**
 * { numbers }: the distinct count across a blob's readings (decodeBlob), or across plain
 * strings. Every run a plain reading finds counts, as main's sweep counts them. So does every run
 * a UTF-16 reading finds, except where a UTF-16 reading from the other byte has made something of
 * a decimal (it merges the digit before the "." into the character before it):
 *   - a run that some UTF-16 reading holds as a decimal's fractional part, when every UTF-16
 *     reading that finds it has it right after a "." and no plain reading finds it;
 *   - a run that only UTF-16 readings find and that is exactly another counted run minus its
 *     first digit (it isn't a second id, and would eat into a numbersInPaths max).
 */
function scan(readings) {
  const plain = new Set(); // runs a plain reading finds
  const bare = new Set(); // runs a UTF-16 reading finds with no "." right before them
  const dotted = new Set(); // ... right after a "." that isn't a decimal point
  const decimal = new Set(); // ... right after a decimal point
  for (const r of readings) {
    const { text, utf16 = false, seams = false } = typeof r === 'string' ? { text: r } : r;
    const found = findNumbers(text, seams);
    if (!utf16) {
      for (const x of found.found) plain.add(x);
      continue;
    }
    for (const x of found.bare) bare.add(x);
    for (const x of found.dotted) dotted.add(x);
    for (const x of found.decimal) decimal.add(x);
  }
  const counted = new Set([...plain, ...bare, ...[...dotted].filter((x) => !decimal.has(x))]);
  const numbers = [...counted].filter((x) => plain.has(x) || ![...counted].some((y) => y.slice(1) === x));
  return { numbers: numbers.length };
}
const homeWords = allow.homeFolders.map((e) => e.value);
const findHome = homeMatcher(homeWords);
/** The distinct places (line and shape) where texts, or a blob's readings, hold a home folder path that counts. */
function homeScan(readings) {
  const places = new Map();
  for (const r of readings) {
    for (const p of findHome(typeof r === 'string' ? r : r.text)) places.set(`${p.line} ${p.shape}`, p);
  }
  return [...places.values()].sort((a, b) => a.line - b.line || (a.shape < b.shape ? -1 : a.shape > b.shape ? 1 : 0));
}
const HOME_SHOWN = 5;
const homeFinding = (places) =>
  `${places.length} home folder path(s), the name withheld: ` +
  `${places
    .slice(0, HOME_SHOWN)
    .map((p) => `line ${p.line} (${p.shape})`)
    .join(', ')}${places.length > HOME_SHOWN ? `, and ${places.length - HOME_SHOWN} more` : ''}`;
const matches = (texts) => scan(texts).numbers > 0 || homeScan(texts).length > 0;

// --- the objects ------------------------------------------------------------------------------

let listed;
try {
  listed = git(repoRoot, ['rev-list', '--objects', ...mode.revs]);
} catch (err) {
  fail(`git rev-list --objects ${mode.revs.join(' ')} failed: ${gitMessage(err)}`);
}
const objects = listed
  .split('\n')
  .filter(Boolean)
  .map((line) => {
    const i = line.indexOf(' ');
    return i < 0 ? { oid: line, path: null } : { oid: line.slice(0, i), path: line.slice(i + 1) };
  });

// Streams `git cat-file --batch`: "<oid> <type> <size>\n<content>\n" per object.
function catFile(oids, onObject) {
  if (oids.length === 0) return Promise.resolve(); // an empty range
  return new Promise((done, reject) => {
    const child = spawn('git', [...GIT, '-C', repoRoot, 'cat-file', '--batch'], {
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let stderr = '';
    child.stderr.on('data', (d) => {
      stderr += d;
    });
    let chunks = [];
    let length = 0;
    let want = null; // { oid, type, size } while reading a body
    const take = (n) => {
      const buf = chunks.length === 1 ? chunks[0] : Buffer.concat(chunks, length);
      chunks = n < buf.length ? [buf.subarray(n)] : [];
      length = buf.length - n;
      return buf.subarray(0, n);
    };
    const peek = () => (chunks.length === 1 ? chunks[0] : Buffer.concat(chunks, length));
    child.stdout.on('data', (chunk) => {
      chunks.push(chunk);
      length += chunk.length;
      for (;;) {
        if (!want) {
          const buf = peek();
          chunks = [buf];
          const nl = buf.indexOf(10);
          if (nl < 0) return;
          const header = take(nl + 1)
            .toString('utf8')
            .trim();
          const [oid, type, size] = header.split(' ');
          if (type === 'missing' || size === undefined) {
            reject(new Error(`git cat-file: ${header}`));
            child.kill();
            return;
          }
          want = { oid, type, size: Number(size) };
        }
        if (length < want.size + 1) return;
        const body = take(want.size + 1).subarray(0, want.size);
        onObject(want, body);
        want = null;
      }
    });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) done();
      else reject(new Error(`git cat-file exited ${code}: ${stderr.trim()}`));
    });
    child.stdin.end(`${oids.join('\n')}\n`);
  });
}

// A commit's or tag's text without the lines that hold object hashes.
const HASH_LINE = /^(?:tree|parent|object) [0-9a-f]{40,64}$/;
function messageText(text) {
  const split = text.indexOf('\n\n');
  const header = split < 0 ? text : text.slice(0, split);
  const message = split < 0 ? '' : text.slice(split + 2);
  return `${header
    .split('\n')
    .filter((l) => !HASH_LINE.test(l))
    .join('\n')}\n\n${message}`;
}

// A tree object is a run of "<mode> <name>\0<raw oid>" entries; the raw oid is half as many bytes
// as the hex id has characters (20 for SHA-1, 32 for SHA-256).
function treeEntries(body, oidBytes) {
  const entries = [];
  let i = 0;
  while (i < body.length) {
    const space = body.indexOf(0x20, i);
    const nul = space < 0 ? -1 : body.indexOf(0x00, space + 1);
    if (nul < 0) break;
    entries.push({
      mode: body.subarray(i, space).toString('latin1'),
      name: body.subarray(space + 1, nul),
      oid: body.subarray(nul + 1, nul + 1 + oidBytes).toString('hex'),
    });
    i = nul + 1 + oidBytes;
  }
  return entries;
}
const isBlobMode = (m) => m === '100644' || m === '100755' || m === '120000';

// Where every object sits, from the trees read: oid -> [{ tree, name }]. A tree is a root when a
// commit (or a tag) points at it.
const parents = new Map();
const roots = new Set();
const listedOids = new Set(objects.map((o) => o.oid));
const placedBlobs = new Set(); // blob oids that a tree read here places
const placedTrees = new Set(); // tree oids that a tree read here places
const readTrees = new Set();
// Folders named home or Users (and root), as tree entries: the names inside them are checked as home folder paths
// once every tree is read. A path covers one place only: a folder moved, copied or with the same content as
// another keeps its tree, so git lists no new path for what's inside it.
const homeFolders = [];
const pathOf = new Map(objects.map((o) => [o.oid, o.path]));
const PATH_CAP = 1000;
const pathMemo = new Map();
/** Every path an object sits at in the trees read (at most PATH_CAP; `capped` if there are more). */
function pathsOf(oid, seen = new Set()) {
  if (pathMemo.has(oid)) return pathMemo.get(oid);
  if (seen.has(oid)) return { paths: [], capped: false }; // can't happen in git; don't loop
  seen.add(oid);
  const out = new Set();
  let capped = false;
  if (roots.has(oid)) out.add('');
  for (const { tree, name } of parents.get(oid) ?? []) {
    const up = pathsOf(tree, seen);
    capped ||= up.capped;
    for (const p of up.paths) {
      if (out.size >= PATH_CAP) {
        capped = true;
        break;
      }
      out.add(p ? `${p}/${name}` : name);
    }
  }
  const result = { paths: [...out], capped };
  pathMemo.set(oid, result);
  return result;
}

const counts = { blob: 0, commit: 0, tag: 0, tree: 0 };
const kinds = { utf8: 0, utf16: 0, legacy: 0, binary: 0 };
let withNul = 0; // blobs also read as UTF-16 at both offsets and byte orders, and region by region
let regionsRead = 0; // the UTF-16 regions in them
let withEscapes = 0; // blobs also read with their escapes decoded
let withMixUps = 0; // blobs also read with a code page mix-up undone
let entriesRead = 0;
const hits = [];
const pending = []; // blobs with long numbers: decided once every tree is read
const hit = (type, oid, where, finding) => hits.push(`${type} ${oid} ${where}: ${finding}`);
const describePath = (path, label) => {
  if (path === null || path === undefined) return label;
  const s = scan([path]);
  const home = homeScan([path]).length > 0;
  if (!s.numbers && !home) return escapeControls(path) || label;
  const what = [s.numbers ? `${s.numbers} long number(s)` : '', home ? 'a home folder path' : ''].filter(Boolean).join(' and ');
  return `(path withheld: it matches too, ${what})`;
};

/** Records a tree's entries in `parents`; returns how many entry names hold a long number. */
function readTree(oid, body) {
  readTrees.add(oid);
  const entries = treeEntries(body, oid.length / 2);
  entriesRead += entries.length;
  let bad = 0;
  for (const e of entries) {
    if (matches(textsOf(e.name))) bad++;
    if (e.mode === '160000') continue; // a submodule's commit: not here
    const list = parents.get(e.oid) ?? [];
    list.push({ tree: oid, name: e.name.toString('utf8') });
    parents.set(e.oid, list);
    if (isBlobMode(e.mode)) placedBlobs.add(e.oid);
    else if (e.mode === '40000') {
      placedTrees.add(e.oid);
      const folder = e.name.toString('utf8');
      if (/^(home|users|root)$/i.test(folder)) homeFolders.push({ tree: oid, child: e.oid, folder });
    }
  }
  return bad;
}

try {
  await catFile(
    objects.map((o) => o.oid),
    ({ oid, type }, body) => {
      counts[type] = (counts[type] ?? 0) + 1;
      const path = pathOf.get(oid);
      const label = { commit: '(commit message)', tag: '(tag message)', tree: '(root tree)' }[type] ?? '(no path)';
      if (type === 'blob') {
        const decoded = decodeBlob(body, path);
        kinds[decoded.kind]++;
        if (decoded.nul) withNul++;
        regionsRead += decoded.regions;
        if (decoded.escapes) withEscapes++;
        if (decoded.mixUps) withMixUps++;
        const s = scan(decoded.readings);
        const home = homeScan(decoded.readings);
        if (s.numbers) pending.push({ oid, ...s, home, existing: false });
        else if (home.length) hit('blob', oid, describePath(path, label), homeFinding(home));
        else if (path && matches([path])) hit('blob', oid, describePath(path, label), 'only the path');
        return;
      }
      let found = null;
      if (type === 'commit' || type === 'tag') {
        const texts = textsOf(body);
        const s = scan(texts.map(messageText));
        const home = homeScan(texts); // the whole text, so that its lines are cat-file's
        const parts = [s.numbers ? `${s.numbers} distinct long number(s)` : '', home.length ? homeFinding(home) : ''].filter(Boolean);
        if (parts.length) found = parts.join('; ');
        const target = texts[0].match(type === 'commit' ? /^tree ([0-9a-f]{40,64})$/m : /^object ([0-9a-f]{40,64})\ntype tree$/m);
        if (target) roots.add(target[1]);
      } else if (type === 'tree') {
        const bad = readTree(oid, body);
        if (bad) found = `${bad} entry name(s) with a match (withheld)`;
      }
      const pathMatches = path ? matches([path]) : false;
      if (found || pathMatches) hit(type, oid, describePath(path, label), found ?? 'only the path');
    },
  );
} catch (err) {
  fail(err.message);
}

// The folders a range's trees place that it didn't write (a moved or copied folder keeps its trees): walked down,
// trees only, for folders named home, Users or root inside them. --all reads every tree already.
{
  const walkedHome = new Set();
  for (;;) {
    const todo = [...placedTrees].filter((o) => !readTrees.has(o) && !walkedHome.has(o));
    if (todo.length === 0) break;
    for (const o of todo) walkedHome.add(o);
    try {
      await catFile(todo, ({ oid, type }, body) => {
        if (type !== 'tree') return;
        for (const e of treeEntries(body, oid.length / 2)) {
          if (e.mode !== '40000') continue;
          placedTrees.add(e.oid);
          const folder = e.name.toString('utf8');
          if (/^(home|users|root)$/i.test(folder)) homeFolders.push({ tree: oid, child: e.oid, folder });
        }
      });
    } catch (err) {
      fail(err.message);
    }
  }
}

// A folder named root is a home folder path itself; inside home or Users, each entry name is the name.
if (homeFolders.length) {
  const inside = new Map();
  try {
    await catFile([...new Set(homeFolders.map((h) => h.child))], ({ oid, type }, body) => {
      if (type === 'tree')
        inside.set(
          oid,
          treeEntries(body, oid.length / 2).map((e) => e.name.toString('utf8')),
        );
    });
  } catch (err) {
    fail(err.message);
  }
  const seen = new Set();
  for (const h of homeFolders) {
    const paths = /^root$/i.test(h.folder) ? [`/${h.folder}/`] : (inside.get(h.child) ?? []).map((n) => `/${h.folder}/${n}/`);
    const places = homeScan(paths);
    if (places.length === 0 || seen.has(`${h.tree} ${h.child}`)) continue;
    seen.add(`${h.tree} ${h.child}`);
    hit('tree', h.tree, '(a folder in a home folder, the name withheld)', `${places.length} home folder path(s) among its folders' names`);
  }
}

// --range, with numbersInPaths allowances in play (either allowlist). A copied or moved file keeps
// its blob id, and a copied or moved directory its tree id, so rev-list lists neither. So:
//   1. walk every tree the base already has that the range's trees place, down to its blobs;
//   2. re-read every blob that has ever sat at an allowed path (in the history of the head or
//      the base) wherever the range places it, for long numbers.
// The decision below then sees every path the range puts such a blob at.
let walked = 0;
let existingRead = 0;
const scopedPaths = [...new Set([base, allow].filter(Boolean).flatMap((a) => a.numbersInPaths.map((e) => e.path)))];
if (range && scopedPaths.length) {
  const walkedBad = []; // reported once every parent is known (pathsOf remembers what it found)
  try {
    for (;;) {
      const todo = [...placedTrees].filter((t) => !listedOids.has(t) && !readTrees.has(t));
      if (todo.length === 0) break;
      await catFile(todo, ({ oid, type }, body) => {
        if (type !== 'tree' || readTrees.has(oid)) return;
        walked++;
        const bad = readTree(oid, body);
        if (bad) walkedBad.push([oid, bad]);
      });
    }
  } catch (err) {
    fail(err.message);
  }
  for (const [oid, bad] of walkedBad) {
    hit(
      'tree',
      oid,
      describePath(pathsOf(oid).paths[0], '(no path)'),
      `a tree the base already has, placed by the range: ${bad} entry name(s) with a match (withheld)`,
    );
  }
  let log;
  try {
    log = git(repoRoot, ['log', '--format=', '--raw', '--no-abbrev', '--no-renames', '-m', '--root', range.head, range.base, '--', ...scopedPaths]);
  } catch (err) {
    fail(`git log of the allowed paths failed: ${gitMessage(err)}`);
  }
  const everAllowed = new Set();
  for (const line of log.split('\n')) {
    const m = line.match(/^:\d+ \d+ ([0-9a-f]+) ([0-9a-f]+) /);
    if (m) for (const oid of [m[1], m[2]]) if (!/^0+$/.test(oid)) everAllowed.add(oid);
  }
  const existing = [...placedBlobs].filter((oid) => everAllowed.has(oid) && !listedOids.has(oid));
  try {
    await catFile(existing, ({ oid, type }, body) => {
      if (type !== 'blob') return;
      existingRead++;
      const s = scan(decodeBlob(body, pathsOf(oid).paths[0]).readings);
      if (s.numbers) pending.push({ oid, ...s, home: [], existing: true }); // the base's content: its home folder paths aren't the range's
    });
  } catch (err) {
    fail(err.message);
  }
}

// A blob's numbers are allowed only where every path it sits at allows them.
for (const b of pending) {
  const { paths, capped } = pathsOf(b.oid);
  const where = paths.length ? paths : [pathOf.get(b.oid) ?? null];
  const lines = [];
  for (const p of where) {
    const numbers = numbersIn.get(p);
    if (numbers !== undefined && b.numbers <= numbers.max) continue;
    lines.push([p, numbers ? `, more than the ${numbers.max} numbersInPaths allows there` : '']);
  }
  const prefix = b.existing ? 'a blob the base already has, placed here by the range: ' : '';
  if (lines.length === 0 && !capped) {
    // Every place it sits allows the numbers it holds. Its home folder paths and its path still count.
    const path = pathOf.get(b.oid);
    if (b.home.length) hit('blob', b.oid, describePath(path, '(no path)'), homeFinding(b.home));
    else if (path && matches([path])) hit('blob', b.oid, describePath(path, '(no path)'), 'only the path');
    continue;
  }
  const home = b.home.length ? `; ${homeFinding(b.home)}` : '';
  const shown = lines.slice(0, 5);
  for (const [p, note] of shown) hit('blob', b.oid, describePath(p, '(no path)'), `${prefix}${b.numbers} distinct long number(s)${note}${home}`);
  if (lines.length > shown.length || capped) {
    hits.push(`blob ${b.oid}: and ${capped ? 'more than ' : ''}${lines.length - shown.length} more path(s) where what it holds isn't allowed`);
  }
}

// --all: the names of the refs themselves.
let refsRead = 0;
if (!range) {
  let refs;
  try {
    refs = git(repoRoot, ['for-each-ref', '--format=%(objectname) %(refname)']);
  } catch (err) {
    fail(`git for-each-ref failed: ${gitMessage(err)}`);
  }
  for (const line of refs.split('\n').filter(Boolean)) {
    refsRead++;
    const i = line.indexOf(' ');
    const s = scan([line.slice(i + 1)]);
    const home = homeScan([line.slice(i + 1)]).length > 0;
    const what = [s.numbers ? `${s.numbers} long number(s)` : '', home ? 'a home folder path' : ''].filter(Boolean).join(' and ');
    if (what) hits.push(`ref ${line.slice(0, i)} (name withheld): ${what}`);
  }
}

// --range: a file with a numbersInPaths allowance that the range changes gets a line with what it
// held before and after, in counts, so growth in an approved file can't go unseen. Not a failure.
const changedLines = [];
if (range && scopedPaths.length) {
  const blobAt = (rev, path) => {
    try {
      return git(repoRoot, ['rev-parse', '--verify', '--quiet', `${rev}:${path}`]).trim();
    } catch {
      return null;
    }
  };
  // null: no file there; 'other': something that isn't a file (a folder, a submodule)
  const held = (oid, path) => {
    if (oid === null) return null;
    let body;
    try {
      body = execFileSync('git', [...GIT, '-C', repoRoot, 'cat-file', 'blob', oid], {
        maxBuffer: 1 << 30,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch {
      return 'other';
    }
    return scan(decodeBlob(body, path).readings);
  };
  for (const path of scopedPaths) {
    const before = blobAt(range.base, path);
    const after = blobAt(range.head, path);
    if (before === after) continue;
    const count = (s) => (s === null ? '(no file)' : s === 'other' ? '(not a file)' : s.numbers);
    changedLines.push(`allowed file changed: ${showPath(path)}: numbers ${count(held(before, path))} → ${count(held(after, path))}`);
  }
}

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const summary =
  `check:privacy ${mode.label}: ${objects.length} objects (${counts.blob} blobs, ${counts.commit} commits, ` +
  `${counts.tag} tags, ${counts.tree} trees with ${entriesRead} entries)` +
  `${range ? '' : ` and ${plural(refsRead, 'ref name')}`}. ` +
  `Blobs also read as UTF-16 by their BOM or NUL pattern: ${kinds.utf16}; with a NUL byte, so also read as UTF-16LE/BE ` +
  `from bytes 0 and 1 and in ${plural(regionsRead, 'UTF-16 region')}: ${withNul}; with \\u or &# escapes, so also read decoded: ${withEscapes}; ` +
  `with characters a PowerShell code page mix-up makes, so also read with it undone: ${withMixUps}; ` +
  `not valid UTF-8, so also read as Latin-1 and Windows-1252: ${kinds.legacy} text, ${kinds.binary} binary` +
  `${range && scopedPaths.length ? `; walked ${plural(walked, 'tree')} the base already has that the range places, and re-read ${plural(existingRead, 'blob')} that sat at an allowed path` : ''}. ` +
  `Looked for home folder paths (a Users, home or root folder; ${plural(homeWords.length, 'allowed word')} for the name) ` +
  `and for 17-20-digit numbers (${allowedNumbers.size} allowlisted, ${plural(numbersIn.size, 'file')} with a numbersInPaths allowance), ` +
  `not for names (D77). Allowlist from ${allowFrom}.`;
const changed = changedLines.length ? `\n${changedLines.join('\n')}` : '';

if (hits.length) {
  console.error(`${summary}${changed}\n${hits.length} hit${hits.length === 1 ? '' : 's'}:`);
  for (const h of hits) console.error(`  ${h}`);
  console.error('Find the commit that added an object with: git log --all --find-object=<oid>');
} else {
  (grew ? console.error : console.log)(`${summary} Nothing found.${changed}`);
}
if (grew) {
  console.error(
    `check:privacy: the range adds allowlist entries. They need the orchestrator's sign-off (D18). Once it's recorded in the task log, re-run with --accept-allowlist-change.`,
  );
}
// Not process.exit(): on Linux it drops what a slow reader of the output hasn't taken yet, and a long list of hits lost
// its end (CI, 2026-12-16).
process.exitCode = hits.length || grew ? 1 : 0;
