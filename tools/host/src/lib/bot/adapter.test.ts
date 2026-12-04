// How the bot's posts become Host tool rows, and what a poll is allowed to change.
import { describe, expect, it } from 'vitest';
import type { HostPlayer } from '@tpg-kit/scoring';
import type { ParsedThreadMessage } from '@tpg-kit/import';
import { BOT_DECISION, lockedDifferences, planBotRound, planIsEmpty, type PlanInput } from './adapter';
import type { BotEntry, BotPerson, BotSubmission } from '@tpg-kit/client';

const person = (id: string, username: string, nick: string | null = null): BotPerson => ({
  id: `bp-${id}`,
  discordUserId: id,
  username,
  globalName: null,
  nick,
});
const SAM = person('111', 'sam_example', 'Sam');
const KIM = person('222', 'kim_example', 'Kim');

const entry = (overrides: Partial<BotEntry> = {}): BotEntry => ({
  id: 'e1',
  position: 0,
  corrected: null,
  effective: { lat: 1.5, lon: 2.5, player: SAM },
  observedName: null,
  viaMention: false,
  sourceLine: '1.5, 2.5',
  ...overrides,
});

const sub = (overrides: Partial<BotSubmission> = {}): BotSubmission => ({
  id: 's1',
  history: 'first',
  print: 'abcd·ef01',
  messageId: 'm1',
  author: SAM,
  postedAt: '2027-01-01T10:00:00.000Z',
  timing: 'on_time',
  isForward: false,
  status: 'seen',
  reason: null,
  editedAfterReview: false,
  heldEdit: false,
  flood: false,
  version: 1,
  text: 'Here it is\n1.5, 2.5',
  entries: [entry()],
  photos: [{ id: 'ph1', isSpoiler: false, state: 'stored' }],
  ...overrides,
});

const plan = (subs: BotSubmission[], current: ParsedThreadMessage[] = [], overrides: Partial<PlanInput> = {}) =>
  planBotRound({ current, subs, players: [], allowCreate: true, resolveName: () => ({ id: 'by-name', match: 'exact' }), ...overrides });

/** A row as a first poll would make it. */
const rowOf = (submission: BotSubmission, players: HostPlayer[] = []) => {
  const first = plan([submission], [], { players });
  return { row: first.inserts[0]!, players: [...players, ...first.newPlayers] };
};

describe('a new post', () => {
  it('becomes a row of the bot', () => {
    const { inserts } = plan([sub()]);
    expect(inserts).toHaveLength(1);
    expect(inserts[0]).toMatchObject({
      id: 's1',
      fingerprint: 'bot:m1',
      username: 'Sam',
      timestamp: '2027-01-01T10:00:00.000Z',
      body: 'Here it is\n1.5, 2.5',
      hasImageIndicator: true,
      source: 'bot',
      reviewed: false,
      excluded: false,
      bot: { status: 'seen', version: 1, messageId: 'm1', photos: [{ id: 'ph1', state: 'stored' }] },
    });
    expect(inserts[0]!.entries[0]).toMatchObject({ player: 'Sam', coord: { lat: 1.5, lng: 2.5 }, sourceLine: '1.5, 2.5', botEntryId: 'e1', botEntryNumber: 1 });
  });

  it('never holds a link to a photo, as those need a login', () => {
    expect(plan([sub()]).inserts[0]!.imageUrls).toEqual([]);
  });

  it('says it has a photo only when it does', () => {
    expect(plan([sub({ photos: [] })]).inserts[0]!.hasImageIndicator).toBe(false);
  });

  it('leaves out an entry with no coordinate yet, but numbers the rest as the bot does', () => {
    const empty = entry({ id: 'e0', effective: { lat: null, lon: null, player: SAM } });
    const { inserts } = plan([sub({ entries: [empty, entry({ id: 'e1' })] })]);
    expect(inserts[0]!.entries.map((each) => [each.botEntryId, each.botEntryNumber])).toEqual([['e1', 2]]);
  });

  it('skips one that was deleted', () => {
    expect(plan([sub({ status: 'withdrawn' })]).inserts).toEqual([]);
  });

  it('flags how it was posted', () => {
    const { inserts } = plan([sub({ timing: 'late', isForward: true, flood: true, heldEdit: true, history: 'used_before', reason: 'No' })]);
    expect(inserts[0]!.bot).toMatchObject({ late: true, forward: true, flood: true, heldEdit: true, history: 'used_before', reason: 'No' });
  });

  it('leaves those out when they say nothing, so rows stay small', () => {
    const info = plan([sub()]).inserts[0]!.bot!;
    expect(Object.keys(info).sort()).toEqual(['messageId', 'photos', 'status', 'version']);
  });
});

describe('what a status means for scoring', () => {
  it.each([
    ['seen', false, false],
    ['incomplete', false, true],
    ['verified', true, false],
    ['rejected', true, true],
    ['ignored', true, true],
    ['needs_edit', true, true],
  ] as const)('%s', (status, reviewed, excluded) => {
    expect(BOT_DECISION[status]).toEqual({ reviewed, excluded });
    expect(plan([sub({ status })]).inserts[0]).toMatchObject({ reviewed, excluded });
  });
});

describe('who a post belongs to', () => {
  it("makes one new player, once, named after the bot's id for them and not their Discord account", () => {
    const { newPlayers, inserts } = plan([sub(), sub({ id: 's2', messageId: 'm2', entries: [entry({ id: 'e2' })] })]);
    expect(newPlayers).toEqual([{ id: 'p-b-bp-111', username: 'sam_example', nickname: 'Sam', discordUserId: '111' }]);
    expect(inserts.map((row) => row.entries[0]!.playerId)).toEqual(['p-b-bp-111', 'p-b-bp-111']);
    expect(inserts[0]!.entries[0]!.match).toBe('none');
  });

  it('finds them by Discord id, whatever they go by now', () => {
    const known: HostPlayer = { id: 'p1', nickname: 'Old name', discordUserId: '111' };
    const result = plan([sub()], [], { players: [known] });
    expect(result.newPlayers).toEqual([]);
    expect(result.playerLinks).toEqual([]);
    expect(result.inserts[0]!.entries[0]).toMatchObject({ playerId: 'p1', match: 'username' });
  });

  it('then by exact username, remembering the id for next time', () => {
    const known: HostPlayer = { id: 'p1', username: 'Sam_Example', nickname: 'Whatever' };
    const result = plan([sub()], [], { players: [known] });
    expect(result.inserts[0]!.entries[0]!.playerId).toBe('p1');
    expect(result.playerLinks).toEqual([{ id: 'p1', discordUserId: '111' }]);
  });

  it('then by exact display name, for players who only came from pasted threads', () => {
    const known: HostPlayer = { id: 'p1', nickname: 'Sam' };
    expect(plan([sub()], [], { players: [known] }).inserts[0]!.entries[0]).toMatchObject({ playerId: 'p1', match: 'exact' });
  });

  it('never by a near match, which could give a post to the wrong person', () => {
    const known: HostPlayer = { id: 'p1', nickname: 'Samm' };
    const result = plan([sub()], [], { players: [known] });
    expect(result.inserts[0]!.entries[0]!.playerId).toBe('p-b-bp-111');
  });

  it('never by a username that only looks alike', () => {
    const known: HostPlayer = { id: 'p1', username: 'sam_other' };
    expect(plan([sub()], [], { players: [known] }).inserts[0]!.entries[0]!.playerId).toBe('p-b-bp-111');
  });

  it('never someone with another Discord account', () => {
    const known: HostPlayer = { id: 'p1', username: 'sam_example', nickname: 'Sam', discordUserId: '999' };
    expect(plan([sub()], [], { players: [known] }).inserts[0]!.entries[0]!.playerId).toBe('p-b-bp-111');
  });

  it("doesn't guess between two people with the same name", () => {
    const players: HostPlayer[] = [
      { id: 'p1', nickname: 'Sam' },
      { id: 'p2', nickname: 'Sam' },
    ];
    expect(plan([sub()], [], { players }).inserts[0]!.entries[0]!.playerId).toBe('p-b-bp-111');
  });

  it('mints nobody on a locked roster, which review flags', () => {
    const result = plan([sub()], [], { allowCreate: false });
    expect(result.newPlayers).toEqual([]);
    expect(result.inserts[0]!.entries[0]).toMatchObject({ playerId: '', match: 'none' });
  });

  it('credits a teammate under their own name', () => {
    const team = entry({ id: 'e2', position: 1, effective: { lat: 3, lon: 4, player: KIM }, viaMention: true });
    const { inserts } = plan([sub({ entries: [entry(), team] })]);
    expect(inserts[0]!.entries[1]).toMatchObject({ player: 'Kim', playerId: 'p-b-bp-222', viaMention: true });
  });

  it('goes by the name typed, when that is all there is', () => {
    const typed = entry({ effective: { lat: 3, lon: 4, player: null }, observedName: 'Joon' });
    expect(plan([sub({ entries: [typed] })]).inserts[0]!.entries[0]).toMatchObject({ player: 'Joon', playerId: 'by-name', match: 'exact' });
  });

  it('falls back to who posted it', () => {
    const anonymous = entry({ effective: { lat: 3, lon: 4, player: null } });
    expect(plan([sub({ entries: [anonymous] })]).inserts[0]!.entries[0]!.player).toBe('Sam');
  });
});

describe('a later poll', () => {
  it('changes nothing when nothing changed, so backups stay put', () => {
    const { row, players } = rowOf(sub());
    const again = plan([sub()], [row], { players });
    expect(planIsEmpty(again)).toBe(true);
  });

  it('still says a player is new, until the host has seen it', () => {
    const { row, players } = rowOf(sub());
    expect(row.entries[0]!.match).toBe('none');
    expect(plan([sub({ version: 2 })], [row], { players }).patches[0]!.change.entries).toBeUndefined();
  });

  it('sends only what differs', () => {
    const { row, players } = rowOf(sub());
    const { patches } = plan([sub({ status: 'verified', version: 2 })], [row], { players });
    expect(patches).toHaveLength(1);
    expect(Object.keys(patches[0]!.change).sort()).toEqual(['bot', 'reviewed']);
    expect(patches[0]!.change.reviewed).toBe(true);
  });

  it('picks up a moved coordinate', () => {
    const { row, players } = rowOf(sub());
    const moved = entry({ corrected: { lat: 9, lon: 9 }, effective: { lat: 9, lon: 9, player: SAM } });
    const { patches } = plan([sub({ entries: [moved], version: 2 })], [row], { players });
    expect(patches[0]!.change.entries![0]).toMatchObject({ coord: { lat: 9, lng: 9 }, corrected: true });
  });

  it('keeps the host rulings through any update', () => {
    const { row, players } = rowOf(sub());
    const ruled: ParsedThreadMessage = {
      ...row,
      bonuses: { photo: 1 },
      immune: true,
      entries: [{ ...row.entries[0]!, scoreAs: { kind: 'spot', coord: { lat: 8, lng: 8 } } }],
    };
    const moved = entry({ corrected: { lat: 9, lon: 9 }, effective: { lat: 9, lon: 9, player: SAM } });
    const result = plan([sub({ entries: [moved], version: 2 })], [ruled], { players });
    expect(result.droppedRulings).toEqual([]);
    expect(result.patches[0]!.change.entries![0]!.scoreAs).toEqual({ kind: 'spot', coord: { lat: 8, lng: 8 } });
    expect(Object.keys(result.patches[0]!.change)).not.toContain('bonuses');
    expect(Object.keys(result.patches[0]!.change)).not.toContain('immune');
  });

  it('keeps bonuses and immunity on the row itself', () => {
    const { row, players } = rowOf(sub());
    expect(plan([sub()], [{ ...row, bonuses: { photo: 1 }, immune: true }], { players }).patches).toEqual([]);
  });

  it('says so when an edit takes a ruling with it', () => {
    const { row, players } = rowOf(sub());
    const ruled = { ...row, entries: [{ ...row.entries[0]!, scoreAs: { kind: 'spot' as const, coord: { lat: 8, lng: 8 } } }] };
    const edited = entry({ id: 'e-new', effective: { lat: 5, lon: 5, player: SAM } });
    const result = plan([sub({ entries: [edited], version: 2 })], [ruled], { players });
    expect(result.droppedRulings).toEqual(['Sam']);
    expect(result.patches[0]!.change.entries![0]!.scoreAs).toBeUndefined();
  });

  it('removes a post that was deleted, or has gone from the round', () => {
    const { row, players } = rowOf(sub());
    expect(plan([sub({ status: 'withdrawn' })], [row], { players }).removes).toEqual([{ id: 's1', name: 'Sam' }]);
    expect(plan([], [row], { players }).removes).toEqual([{ id: 's1', name: 'Sam' }]);
  });

  it('leaves alone anything that came from a paste', () => {
    const pasted = { id: 'x', fingerprint: 'f', source: 'thread', entries: [], username: 'Someone' } as unknown as ParsedThreadMessage;
    const result = plan([], [pasted]);
    expect(planIsEmpty(result)).toBe(true);
  });

  it('reports who has just been verified, once', () => {
    const { row, players } = rowOf(sub());
    const verified = plan([sub({ status: 'verified', version: 2 })], [row], { players });
    expect(verified.newlyVerified.map((each) => each.id)).toEqual(['s1']);
    const already = { ...row, reviewed: true, excluded: false };
    expect(plan([sub({ status: 'verified', version: 3 })], [already], { players }).newlyVerified).toEqual([]);
    expect(plan([sub({ status: 'verified' })]).newlyVerified.map((each) => each.id)).toEqual(['s1']);
    expect(plan([sub({ status: 'rejected' })]).newlyVerified).toEqual([]);
  });

  it('remembers a Discord id only once', () => {
    const known: HostPlayer = { id: 'p1', username: 'sam_example' };
    const result = plan([sub(), sub({ id: 's2', messageId: 'm2' })], [], { players: [known] });
    expect(result.playerLinks).toEqual([{ id: 'p1', discordUserId: '111' }]);
  });
});

describe('a locked round', () => {
  const frozen = () => rowOf(sub()).row;

  it('has nothing to say when the bot agrees', () => {
    expect(lockedDifferences([frozen()], [sub()])).toEqual({ gone: 0, changed: 0, added: 0 });
  });

  it("doesn't count what can't change a result", () => {
    expect(lockedDifferences([frozen()], [sub({ version: 9, history: 'used_before', text: 'Edited words', heldEdit: true })])).toEqual({
      gone: 0,
      changed: 0,
      added: 0,
    });
  });

  it('counts a post that has gone', () => {
    expect(lockedDifferences([frozen()], [])).toMatchObject({ gone: 1 });
    expect(lockedDifferences([frozen()], [sub({ status: 'withdrawn' })])).toMatchObject({ gone: 1 });
  });

  it('counts a different decision or coordinate', () => {
    expect(lockedDifferences([frozen()], [sub({ status: 'rejected' })])).toMatchObject({ changed: 1 });
    expect(lockedDifferences([frozen()], [sub({ entries: [entry({ effective: { lat: 9, lon: 9, player: SAM } })] })])).toMatchObject({ changed: 1 });
  });

  it('counts a post it never saw', () => {
    expect(lockedDifferences([frozen()], [sub(), sub({ id: 's2' })])).toMatchObject({ added: 1 });
  });

  it('ignores anything that came from a paste', () => {
    const pasted = { id: 'x', source: 'thread', entries: [] } as unknown as ParsedThreadMessage;
    expect(lockedDifferences([pasted], [])).toEqual({ gone: 0, changed: 0, added: 0 });
  });
});
