// Runbook step 9's check (scripts/check-moderation.mjs, D75): is the moderation file the
// owner downloaded one the Worker can read? It says "readable" with a count, or "unreadable", and
// nothing else: no entry, no byte of the file, not the parse error (which quotes the file's start).
// The files here are synthetic; the README's own command is run as written, on one of them.
import { spawnSync } from 'node:child_process';
import { URL } from 'node:url';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { checkModeration } from '../scripts/check-moderation.mjs';

const PACKAGE_DIR = fileURLToPath(new URL('..', import.meta.url));
const SCRIPT = fileURLToPath(new URL('../scripts/check-moderation.mjs', import.meta.url));
const dir = mkdtempSync(join(tmpdir(), 't095-moderation-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

let n = 0;
/** A file in the temp folder holding `content`. */
function file(content: string | Uint8Array): string {
  const path = join(dir, `moderation-${++n}.json`);
  writeFileSync(path, content);
  return path;
}

/** The script as the owner runs it, from apps/worker: its exit code and everything it prints. */
function check(...args: string[]) {
  const r = spawnSync(process.execPath, [SCRIPT, ...args], { cwd: PACKAGE_DIR, encoding: 'utf8' });
  return { code: r.status, out: r.stdout, err: r.stderr };
}

/** The Worker's shape (leaderboard/listing.ts): a slug to a state, or to a decision naming its owner. */
const VALID = {
  'spring-cup': 'approved',
  'autumn-cup': { state: 'featured', discord_id: 'owner-ref-a' },
  'muted-cup': { state: 'hidden', discord_id: 'owner-ref-b' },
};
/** What a file holds that must never be printed. */
const SECRETS = ['spring-cup', 'autumn-cup', 'owner-ref', 'approved', 'featured', 'discord_id', '{', '"'];

describe('scripts/check-moderation.mjs', () => {
  it('says a file the Worker reads is readable, with its entries counted, and shows none of them', () => {
    for (const [content, line] of [
      [JSON.stringify(VALID), 'readable, 3 entries'],
      [JSON.stringify(VALID, null, 2), 'readable, 3 entries'],
      [JSON.stringify({ 'spring-cup': 'approved' }), 'readable, 1 entry'],
      ['{}', 'readable, 0 entries'],
    ]) {
      const r = check(file(content));
      expect(r).toEqual({ code: 0, out: `${line}\n`, err: '' });
      for (const secret of SECRETS) expect(r.out.includes(secret), secret).toBe(false);
    }
  });

  it('says a file it can’t read is unreadable, and nothing else: not the parse error, not a byte of the file', () => {
    const corrupt = [
      '{"spring-cup": "approved", "owner-ref-c": tru',
      'not json {x',
      '',
      ' ',
      `${JSON.stringify(VALID)} trailing`,
      // parsable, but not a map of decisions, as listing.ts's loadModeration refuses them
      'null',
      '[]',
      JSON.stringify([VALID]),
      '"approved"',
      '42',
      'true',
    ];
    const bytes = [
      // not UTF-8
      Uint8Array.from([0x7b, 0x22, 0xff, 0xfe, 0x22, 0x3a, 0x31, 0x7d]),
      // a byte-order mark first: the Worker writes none, and may not read one, so it isn't taken
      new Uint8Array([0xef, 0xbb, 0xbf, ...new TextEncoder().encode(JSON.stringify(VALID))]),
    ];
    for (const content of [...corrupt, ...bytes]) {
      const r = check(file(content));
      expect(r, String(content)).toEqual({ code: 1, out: 'unreadable\n', err: '' });
    }
    // nor a file that isn't there
    expect(check(join(dir, 'missing.json'))).toEqual({ code: 1, out: 'unreadable\n', err: '' });
  });

  it('reads the file as the Worker does: a JSON object is readable, anything else isn’t', () => {
    const enc = (s: string) => new TextEncoder().encode(s);
    expect(checkModeration(enc('{"a":"approved","b":{"state":"hidden"}}'))).toEqual({ readable: true, entries: 2 });
    for (const s of ['', '{', 'null', '[]', '[{}]', '"x"', '1']) expect(checkModeration(enc(s)), s).toEqual({ readable: false });
  });

  it('takes one path, and asks for it otherwise (exit 2), reading nothing', () => {
    const path = file(JSON.stringify(VALID));
    for (const args of [[], [path, path], ['--file', path], ['-']]) {
      const r = check(...args);
      expect([args.join(' '), r.code, r.err]).toEqual([args.join(' '), 2, '']);
      expect(r.out).toMatch(/^usage: node scripts\/check-moderation\.mjs <the moderation\.json you downloaded>\n$/);
    }
  });
});

describe("the runbook's step 9", () => {
  const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8');
  const runbook = readme.slice(readme.indexOf('## The runbook'));
  const step9 = runbook.slice(runbook.indexOf('\n9. '), runbook.indexOf('\n10. '));
  /** The inline commands a text gives (a line break inside one is a space). */
  const commands = (text: string) => [...text.matchAll(/`([^`]+)`/g)].map((m) => m[1].replace(/\s*\n\s*/g, ' '));

  it('runs in Git Bash as typed: no `!` in any runbook command, which an interactive bash reads as a history event', () => {
    expect(runbook.length).toBeGreaterThan(1000);
    expect(commands(runbook).filter((c) => c.includes('!'))).toEqual([]);
  });

  it('downloads the file outside the repos, checks it with this script only once the download worked, and deletes it', () => {
    const run = commands(step9).filter((c) => /^(pnpm|node|rm) /.test(c));
    expect(run.length).toBe(1);
    const [download, checkIt, remove] = run[0].split(/ && | ; /);
    expect(run[0]).toMatch(
      /^pnpm exec wrangler r2 object get "<bucket>\/games-directory\/moderation\.json" --remote --file (\S+) && node scripts\/check-moderation\.mjs \1 ; rm -f \1$/,
    );
    expect(download).toMatch(/--file ~\/tpg-kit-staging\/[\w.-]+\.json$/);
    expect(remove).toMatch(/^rm -f /);
    // the check as written, from apps/worker, on a synthetic file in place of the download
    const [node, script, path] = checkIt.split(' ');
    expect([node, path.startsWith('~/tpg-kit-staging/')]).toEqual(['node', true]);
    for (const [content, line] of [
      [JSON.stringify(VALID), 'readable, 3 entries\n'],
      ['{"spring-cup": tru', 'unreadable\n'],
    ]) {
      const r = spawnSync(process.execPath, [script, file(content)], { cwd: PACKAGE_DIR, encoding: 'utf8' });
      expect([r.stdout, r.stderr]).toEqual([line, '']);
    }
    expect(step9).toContain('`readable, <N> entries`');
    expect(step9).toContain('`unreadable`');
  });
});
