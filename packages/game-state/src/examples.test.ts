import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { EXAMPLES } from './examples';
import { parseGameDocuments } from './parse';
import type { StdGame } from './types';

const dir = new URL('../spec/files/', import.meta.url);
const files = readdirSync(dir)
  .filter((f) => f.endsWith('.yml'))
  .sort();

function parseClean(text: string): StdGame {
  const { games, errors, warnings } = parseGameDocuments(text);
  expect(errors).toEqual([]);
  expect(warnings).toEqual([]);
  expect(games).toHaveLength(1);
  return games[0];
}

describe('the spec example files', () => {
  it('are the five documented in SPEC.md', () => {
    const spec = readFileSync(new URL('../spec/SPEC.md', import.meta.url), 'utf8');
    const listed = [...spec.matchAll(/^\| `([\w-]+\.yml)` \|/gm)].map((m) => m[1]).sort();
    expect(files).toEqual(listed);
  });

  it.each(files)('%s parses with no errors or warnings', (f) => {
    parseClean(readFileSync(new URL(f, dir), 'utf8'));
  });

  it('cover the schema between them', () => {
    const games = files.map((f) => parseClean(readFileSync(new URL(f, dir), 'utf8')));
    const rounds = games.flatMap((g) => g.rounds);
    const subs = rounds.flatMap((r) => r.submissions);
    expect(new Set(rounds.flatMap((r) => r.targets.map((t) => t.type)))).toEqual(new Set(['point', 'line', 'area']));
    expect(new Set(games.map((g) => g.mode))).toEqual(new Set(['standard', 'gauntlet']));
    expect(games.some((g) => g.participants.some((p) => p.members))).toBe(true);
    expect(games.some((g) => g.participants.some((p) => !p.members))).toBe(true);
    expect(subs.some((s) => s.aggregate === 'midpoint')).toBe(true);
    expect(subs.some((s) => s.photos.some((p) => p.by))).toBe(true);
    expect(rounds.some((r) => r.submissions.length === 0)).toBe(true);
    expect(rounds.some((r) => r.endsAt === null)).toBe(true);
    expect(games.some((g) => g.endsAt === null)).toBe(true);
  });
});

describe('EXAMPLES', () => {
  it.each(EXAMPLES.map((e) => [e.id, e.yaml]))('%s parses with no errors or warnings', (_id, yaml) => {
    parseClean(yaml);
  });
});
