import { describe, expect, it } from 'vitest';
import type { MissingPlayer } from '@tpg-kit/format';
import type { HostPlayer } from '@tpg-kit/scoring';
import {
  announcementRole,
  botOffers,
  botTargets,
  isReminderTemplate,
  isResultsTemplate,
  lastsMsUntil,
  mentionedUserIds,
  mentionsInWords,
  nameFromBot,
  parseThreadLink,
  pickAnnouncement,
  reminderPeople,
  targetsFromBot,
} from './rounds';
import type { BotRoundTarget } from '@tpg-kit/board';
import { DEFAULT_REMINDER_TEMPLATE, DEFAULT_RESULTS_TEMPLATE, DEFAULT_TEMPLATE } from '@tpg-kit/browser/host';

// Discord ids, made up (D18: in groups of six, so no file holds a long run of digits).
const ID1 = '100000' + '000000' + '000001';
const ID2 = '100000' + '000000' + '000002';
const ID3 = '100000' + '000000' + '000003';
const ID4 = '100000' + '000000' + '000004';
const ID5 = '100000' + '000000' + '000005';
const ID6 = '100000' + '000000' + '000006';

describe('targets for the bot', () => {
  it("are in the standard's shapes, with nothing rounded", () => {
    expect(botTargets([{ coord: { lat: 1.123456789, lng: 2 } }])).toEqual([{ type: 'point', at: { lat: 1.123456789, lon: 2 } }]);
    expect(botTargets([{ coord: { lat: 1, lng: 2 }, lineEnd: { lat: 3, lng: 4 } }])).toEqual([
      {
        type: 'line',
        path: [
          { lat: 1, lon: 2 },
          { lat: 3, lon: 4 },
        ],
      },
    ]);
    expect(botTargets([{ coord: { lat: 1, lng: 2 }, radius: 2.5 }])).toEqual([
      { type: 'point', at: { lat: 1, lon: 2 }, ext: { shape: 'circle', radiusKm: 2.5 } },
    ]);
  });

  it('keep their order, and there can be none', () => {
    expect(botTargets([{ coord: { lat: 1, lng: 2 } }, { coord: { lat: 3, lng: 4 } }]).map((target) => (target as { at: { lat: number } }).at.lat)).toEqual([
      1, 3,
    ]);
    expect(botTargets([])).toEqual([]);
  });
});

describe('how long a round lasts', () => {
  const now = new Date('2027-03-10T12:00:00').getTime();

  it('runs to its end time', () => {
    expect(lastsMsUntil('2027-03-10T14:30', now)).toBe(2.5 * 3_600_000);
  });

  it.each([[undefined], [''], ['soon'], ['2027-03-10T11:00'], ['2027-03-10T12:00']])("isn't set by %j", (endTime) => {
    expect(lastsMsUntil(endTime, now)).toBeUndefined();
  });

  it("isn't more than the bot takes: a year", () => {
    expect(lastsMsUntil('2028-03-09T12:00', now)).toBe(365 * 86_400_000);
    expect(lastsMsUntil('2028-03-09T12:01', now)).toBeUndefined();
  });
});

describe('who a results post mentions', () => {
  it('finds real mentions, once each', () => {
    expect(mentionedUserIds(`Well done <@${ID1}> and <@!${ID2}>, and <@${ID1}> again`)).toEqual([ID1, ID2]);
  });

  it("doesn't take a handle, a role, or everyone", () => {
    expect(mentionedUserIds(`@sam_example <@&${ID1}> @everyone <@123>`)).toEqual([]);
  });

  it('reads as Discord shows it in a preview: a name when known, else @someone', () => {
    const names: Record<string, string> = { [ID1]: 'Sam' };
    expect(mentionsInWords(`Well done <@${ID1}>!\n-# Posted by <@!${ID2}>`, (id) => names[id])).toBe('Well done @Sam!\n-# Posted by @someone');
    expect(mentionsInWords(`<@&${ID1}> @everyone`, () => 'Sam')).toBe(`<@&${ID1}> @everyone`);
  });
});

describe("a bot round's title, as a name here", () => {
  it('is taken when it is a name of its own', () => {
    expect(nameFromBot('  Bonus round ')).toBe('Bonus round');
    expect(nameFromBot('Round 4: the finale')).toBe('Round 4: the finale');
  });

  it.each([['Round 3'], ['round 12'], ['Round #2'], [''], [undefined]])("isn't, for the bot's default %j", (title) => {
    expect(nameFromBot(title)).toBeUndefined();
  });
});

describe('what a template is for', () => {
  it.each(['{results}', '{podium}', 'And the winner: {winner:dist}', '{resultCount} played'])('%s is results', (template) => {
    expect(isResultsTemplate(template)).toBe(true);
    expect(isReminderTemplate(template)).toBe(false);
  });

  it.each(['{missing}', 'Still waiting on {missing:played:3}'])('%s is a reminder', (template) => {
    expect(isReminderTemplate(template)).toBe(true);
    expect(isResultsTemplate(template)).toBe(false);
  });

  it('a count of who is missing, or a new round, is neither', () => {
    for (const template of ['{missingCount} to go', 'New round! {targets}', '']) {
      expect(isReminderTemplate(template)).toBe(false);
      expect(isResultsTemplate(template)).toBe(false);
    }
    expect(isResultsTemplate(undefined)).toBe(false);
  });
});

describe('what a message can do through the bot', () => {
  const message = (name: string, template: string) => ({ name, template });
  const start = message('New round', 'Round {round} is on! {targets}');
  const end = message('Round over', "Time's up for round {round}!");
  const results = message('Results', '{podium}');
  const reminder = message('Reminder', 'Still waiting on {missing}');
  const hint = message('Hint', 'Think warmer');

  it("offers nothing before the round is on Discord: starting it is the round bar's", () => {
    for (const each of [start, end, results, reminder, hint]) {
      expect(botOffers(undefined, each, false)).toEqual([]);
      expect(botOffers('scheduled', each, false)).toEqual([]);
    }
  });

  it('while a round is open, a reminder goes as a reminder, and can only do that', () => {
    expect(botOffers('open', reminder, false)).toEqual(['remind']);
  });

  it('fixes the start post with the start message, once the round is on Discord', () => {
    expect(botOffers('open', start, false)).toEqual(['edit']);
    expect(botOffers('closed', start, false)).toEqual(['edit']);
  });

  it("fixes the closing post only once there is one: ending is the round bar's", () => {
    expect(botOffers('open', end, false)).toEqual([]);
    expect(botOffers('closed', end, false)).toEqual(['edit']);
  });

  it("fixes the results post once it has gone out: posting it is the round bar's", () => {
    expect(botOffers('closed', results, false)).toEqual([]);
    expect(botOffers('closed', results, true)).toEqual(['edit']);
  });

  it('posts anything else as a message of its own', () => {
    expect(botOffers('open', hint, false)).toEqual(['post']);
    expect(botOffers('closed', hint, false)).toEqual(['post']);
  });

  it("doesn't remind anyone once a round is closed", () => {
    expect(botOffers('closed', reminder, false)).toEqual([]);
  });
});

describe('who a reminder pings', () => {
  const players: HostPlayer[] = [
    { id: 'a', nickname: 'Ann', discordUserId: ID3 },
    { id: 'b', nickname: 'Bo', username: ID4 },
    { id: 'c', nickname: 'Cy', username: 'cy_example' },
    { id: 'd', nickname: 'Di', discordUserId: ID5 },
  ];
  const missing: MissingPlayer[] = [
    { id: 'a', name: 'Ann', lastPlayedAgo: 1 },
    { id: 'b', name: 'Bo', lastPlayedAgo: 5 },
    { id: 'c', name: 'Cy', lastPlayedAgo: 1 },
    { id: 'd', name: 'Di', lastPlayedAgo: 1, optedOut: true },
    { name: 'Nobody known' },
  ];

  it("uses a Discord id, or a handle that is one, and says who it can't reach", () => {
    expect(reminderPeople('{missing}', missing, players)).toEqual({ userIds: [ID3, ID4], unreachable: ['Cy', 'Nobody known'] });
  });

  it('never pings someone who opted out here', () => {
    expect(reminderPeople('{missing}', missing, players).userIds).not.toContain(ID5);
  });

  it('narrows as the template does', () => {
    expect(reminderPeople('{missing:played:2}', missing, players)).toEqual({ userIds: [ID3], unreachable: ['Cy'] });
  });

  it('pings nobody for a template that lists nobody', () => {
    expect(reminderPeople('{missingCount} to go', missing, players)).toEqual({ userIds: [], unreachable: [] });
  });
});

describe('targets coming back from the bot', () => {
  const at = (lat: number, lon: number) => ({ lat, lon });
  const target = (id: string, position: number, geometry: unknown, ext?: unknown): BotRoundTarget => ({
    id,
    position,
    geometry,
    visibility: 'public',
    ...(ext ? { ext } : {}),
  });

  it('read the shapes this tool sends, in order, and round-trip', () => {
    const sent = [{ coord: { lat: 1.123456789, lng: 2 } }, { coord: { lat: 3, lng: 4 } }];
    const back = targetsFromBot(
      botTargets(sent)
        .map((each, i) => target(`t${i}`, i + 1, each))
        .reverse(),
    );
    expect(back).toEqual({ targets: sent, mode: 'point', ids: ['t0', 't1'], ignored: [] });
  });

  it('read a circle from its ext, and a two-point line', () => {
    expect(targetsFromBot([target('c', 1, { type: 'point', at: at(1, 2) }, { shape: 'circle', radiusKm: 3 })])).toEqual({
      targets: [{ coord: { lat: 1, lng: 2 }, radius: 3 }],
      mode: 'circle',
      radiusKm: 3,
      ids: ['c'],
      ignored: [],
    });
    expect(targetsFromBot([target('l', 1, { type: 'line', path: [at(1, 2), at(3, 4)] })])).toMatchObject({
      targets: [{ coord: { lat: 1, lng: 2 }, lineEnd: { lat: 3, lng: 4 } }],
      mode: 'line',
    });
  });

  it('read jsonb that came back as a string', () => {
    expect(targetsFromBot([target('s', 1, JSON.stringify({ type: 'point', at: at(5, 6) }), JSON.stringify({ shape: 'circle', radiusKm: 2 }))]).targets).toEqual(
      [{ coord: { lat: 5, lng: 6 }, radius: 2 }],
    );
  });

  it("leave out what a round here can't hold, and say what it was", () => {
    const back = targetsFromBot([
      target('p', 1, { type: 'point', at: at(1, 1) }),
      target('a', 2, { type: 'area', area: [at(0, 0), at(0, 1), at(1, 1)] }),
      target('l3', 3, { type: 'line', path: [at(0, 0), at(0, 1), at(1, 1)] }),
      target('x', 4, { type: 'blob' }),
      target('bad', 5, { type: 'point', at: at(95, 0) }),
    ]);
    expect(back.ids).toEqual(['p']);
    expect(back.ignored).toEqual(['an area', 'a line through 3 points', "a target I don't recognise", "a target I don't recognise"]);
  });

  it("don't bend one kind into another: a round has one mode", () => {
    const lines = targetsFromBot([
      target('l', 1, { type: 'line', path: [at(1, 2), at(3, 4)] }),
      target('c', 2, { type: 'point', at: at(1, 1) }, { shape: 'circle', radiusKm: 2 }),
      target('p', 3, { type: 'point', at: at(5, 5) }),
    ]);
    expect([lines.mode, lines.ids, lines.ignored]).toEqual(['line', ['l', 'p'], ['a circle, in a round of lines']]);
    const circles = targetsFromBot([
      target('c', 1, { type: 'point', at: at(1, 1) }, { shape: 'circle', radiusKm: 2 }),
      target('p', 2, { type: 'point', at: at(5, 5) }),
      target('c2', 3, { type: 'point', at: at(6, 6) }, { shape: 'circle', radiusKm: 9 }),
    ]);
    expect([circles.mode, circles.radiusKm, circles.ids, circles.ignored]).toEqual([
      'circle',
      2,
      ['c'],
      ['a point, in a round of circles', 'a circle of another size'],
    ]);
  });
});

describe('a thread from what a host pastes', () => {
  it.each([
    [`https://discord.com/channels/${ID1}/${ID2}`, { guildId: ID1, threadId: ID2 }],
    [`  https://ptb.discord.com/channels/${ID1}/${ID2}/${ID6}  `, { guildId: ID1, threadId: ID2 }],
    [`discordapp.com/channels/${ID1}/${ID2}/`, { guildId: ID1, threadId: ID2 }],
    [ID2, { threadId: ID2 }],
  ])('reads %j', (text, thread) => {
    expect(parseThreadLink(text)).toEqual(thread);
  });

  it.each([[''], ['a thread'], [`https://discord.com/channels/@me/${ID2}`], [`https://example.com/channels/${ID1}/${ID2}`]])("doesn't read %j", (text) => {
    expect(parseThreadLink(text)).toBeNull();
  });
});

describe('which message is which', () => {
  const message = (name: string, template: string) => ({ name, template });

  it('knows the stock messages', () => {
    expect(announcementRole(message('New round', DEFAULT_TEMPLATE))).toBe('start');
    expect(announcementRole(message('Reminder', DEFAULT_REMINDER_TEMPLATE))).toBe('reminder');
    expect(announcementRole(message('Results', DEFAULT_RESULTS_TEMPLATE))).toBe('results');
    expect(announcementRole(message('Message', ''))).toBeNull();
  });

  it("takes a round's end by its name, but not a heads-up about an end still to come", () => {
    expect(announcementRole(message('Round over', "Time's up for round {round}!"))).toBe('end');
    expect(announcementRole(message('Closing soon', 'Round {round} closes {end:relative}'))).toBeNull();
    expect(announcementRole(message('Hint', 'Think warmer'))).toBeNull();
  });

  it('picks the first of a kind', () => {
    const list = [message('Hint', 'Think warmer'), message('Round start', 'Go!'), message('New round', '{targets}')];
    expect(pickAnnouncement(list, 'start')?.name).toBe('Round start');
    expect(pickAnnouncement(list, 'end')).toBeUndefined();
  });
});
