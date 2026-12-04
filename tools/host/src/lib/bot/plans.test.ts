import { describe, expect, it } from 'vitest';
import { buildEndPlan, buildResultsPlan, buildStartPlan, type EndPlanInput, type StartPlanInput, buildFinishPlan } from './plans';

const NOW = new Date('2027-03-10T12:00').getTime();

function start(change: Partial<StartPlanInput> = {}, round: Partial<StartPlanInput['round']> = {}): StartPlanInput {
  return {
    round: { id: 'r4', index: 4, status: 'active', endTime: '2027-03-10T15:00', ...round },
    isCurrent: true,
    linked: true,
    targets: [{ coord: { lat: 1.5, lng: 2.5 } }],
    botRoundStatus: null,
    otherOpen: null,
    template: 'Round 4 is on!',
    botPost: null,
    board: null,
    boardRefusal: null,
    now: NOW,
    ...change,
  };
}

describe('the plan to start a round', () => {
  it("says what goes: title, targets, end time and the host's words", () => {
    expect(buildStartPlan(start())).toEqual({
      roundId: 'r4',
      title: 'Round 4',
      targets: [{ type: 'point', at: { lat: 1.5, lon: 2.5 } }],
      endsAt: new Date('2027-03-10T15:00').toISOString(),
      lastsMs: 3 * 3_600_000,
      laterStart: null,
      text: 'Round 4 is on!',
      textSource: 'template',
      closesFirst: null,
      board: null,
      problems: [],
      blocked: null,
    });
  });

  it("says when it will update a board, and when it can't", () => {
    expect(buildStartPlan(start({ board: { slug: 'cup' } })).board).toEqual({ slug: 'cup' });
    const refused = buildStartPlan(start({ board: { slug: 'cup' }, boardRefusal: "That server isn't set up for boards yet." }));
    expect(refused.board).toBeNull();
    expect(refused.problems).toContain("That server isn't set up for boards yet.");
  });

  it("goes by the round's own name when it has one", () => {
    expect(buildStartPlan(start({}, { name: '  The finale ' })).title).toBe('The finale');
  });

  it("uses the bot's own words when the host has none, if the game has them on", () => {
    const own = buildStartPlan(start({ template: null, botPost: { on: true, text: 'Round 4 has started.' } }));
    expect([own.text, own.textSource]).toEqual(['Round 4 has started.', 'bot']);
    const off = buildStartPlan(start({ template: '  ', botPost: { on: false, text: 'Round 4 has started.' } }));
    expect([off.text, off.textSource, off.problems]).toEqual([null, 'none', []]);
  });

  it("says so when it couldn't ask the bot", () => {
    expect(buildStartPlan(start({ template: null, botPost: null })).problems[0]).toContain("couldn't ask the bot");
  });

  it('names what the host should know, without stopping it', () => {
    const bare = buildStartPlan(start({ targets: [] }, { endTime: undefined }));
    expect(bare.problems).toEqual(['No targets yet.', 'No end time: it stays open until you end it.']);
    expect([bare.endsAt, bare.lastsMs, bare.blocked]).toEqual([null, undefined, null]);
    expect(buildStartPlan(start({}, { endTime: '2027-03-10T11:00' })).problems).toEqual(['Its end time has passed: it stays open until you end it.']);
  });

  it('never plans a length the bot would refuse: more than a year is no end time', () => {
    const far = buildStartPlan(start({}, { endTime: '2028-04-01T12:00' }));
    expect([far.endsAt, far.lastsMs]).toEqual([null, undefined]);
    expect(far.problems[0]).toContain('more than a year away');
  });

  it('says when the round was set to start later here: it opens now all the same', () => {
    expect(buildStartPlan(start({}, { startTime: '2027-03-10T14:00' })).laterStart).toBe('2027-03-10T14:00');
    expect(buildStartPlan(start({}, { startTime: '2027-03-10T09:00' })).laterStart).toBeNull();
    expect(buildStartPlan(start({}, { startTime: undefined })).laterStart).toBeNull();
  });

  it('closes a round still open on the bot first', () => {
    expect(buildStartPlan(start({ otherOpen: { id: 'b3', title: 'Round 3' } })).closesFirst).toEqual({ id: 'b3', title: 'Round 3' });
  });

  it("won't start what can't be started", () => {
    expect(buildStartPlan(start({ linked: false })).blocked).toContain("isn't connected");
    expect(buildStartPlan(start({}, { status: 'locked' })).blocked).toBe('Round 4 is locked.');
    expect(buildStartPlan(start({ isCurrent: false })).blocked).toContain('current round first');
    expect(buildStartPlan(start({ botRoundStatus: 'open' }, { botRoundId: 'b4' })).blocked).toContain('already open');
    expect(buildStartPlan(start({ botRoundStatus: 'scheduled' }, { botRoundId: 'b4' })).blocked).toContain('by itself');
    expect(buildStartPlan(start({ botRoundStatus: 'closed' }, { botRoundId: 'b4' })).blocked).toContain('closed there');
  });
});

describe('the plan to end a round', () => {
  const open = { id: 'b4', title: 'Round 4' };
  const end = (change: Partial<EndPlanInput> = {}): EndPlanInput => ({
    linked: true,
    botRoundId: 'b4',
    open,
    template: null,
    botPost: null,
    submissions: 3,
    ...change,
  });
  const own = { on: true, text: '**Round 4** is closed, with 12 submissions.\n-# Posted by <@111>' };

  it("closes the game's open round, with the host's words", () => {
    expect(buildEndPlan(end({ template: 'That was round 4.' }))).toEqual({
      closes: open,
      text: 'That was round 4.',
      textSource: 'template',
      problems: [],
      blocked: null,
    });
  });

  it("or the bot's own, with the round's real count in place of its example, or none", () => {
    expect(buildEndPlan(end({ botPost: own }))).toMatchObject({ text: '**Round 4** is closed, with 3 submissions.\n-# Posted by <@111>', textSource: 'bot' });
    expect(buildEndPlan(end({ botPost: own, submissions: 1 })).text).toContain('with 1 submission.');
    expect(buildEndPlan(end({ botPost: { on: false, text: 'x' } }))).toMatchObject({ text: null, textSource: 'none', problems: [] });
  });

  it("describes the bot's own line rather than show a count it can't vouch for", () => {
    // The round it closes isn't the one on screen, so the count here is another round's.
    expect(buildEndPlan(end({ botPost: own, botRoundId: 'b3' }))).toMatchObject({ text: null, textSource: 'bot' });
    // A line with no count this can find.
    expect(buildEndPlan(end({ botPost: { on: true, text: 'Round 4 is over.' } }))).toMatchObject({ text: null, textSource: 'bot' });
  });

  it('says when the open round is another one, and stops when nothing is open', () => {
    expect(buildEndPlan(end({ open: { id: 'b9', title: 'Round 9' }, template: 'x' })).problems[0]).toContain('Round 9');
    expect(buildEndPlan(end({ open: null, template: 'x' })).blocked).toContain('no round open');
  });
});

describe('the plan to post results', () => {
  const round = { id: 'r4', index: 4, status: 'locked' as const, botRoundId: 'b4' };

  it("posts a locked round's results message", () => {
    expect(buildResultsPlan({ round, linked: true, botRoundStatus: 'closed', template: '🏆 Sam' })).toEqual({
      roundId: 'r4',
      botRoundId: 'b4',
      title: 'Round 4',
      text: '🏆 Sam',
      posted: false,
      problems: [],
      blocked: null,
    });
  });

  it("says why it can't, in order", () => {
    expect(buildResultsPlan({ round: { ...round, botRoundId: undefined }, linked: true, botRoundStatus: null, template: 'x' }).blocked).toContain(
      "wasn't on the bot",
    );
    expect(buildResultsPlan({ round: { ...round, status: 'active' }, linked: true, botRoundStatus: 'closed', template: 'x' }).blocked).toContain(
      'Lock the round first',
    );
    expect(buildResultsPlan({ round, linked: true, botRoundStatus: 'open', template: 'x' }).blocked).toContain('End it first');
    expect(buildResultsPlan({ round, linked: true, botRoundStatus: 'closed', template: null }).blocked).toContain('results message');
    const again = buildResultsPlan({ round: { ...round, botResultsPosted: true }, linked: true, botRoundStatus: 'closed', template: 'x' });
    expect([again.posted, again.blocked]).toEqual([true, "You've posted this round's results already. You can still fix that post."]);
  });
});

describe('the plan to finish a round', () => {
  const round = { id: 'r4', index: 4, status: 'active' as const, botRoundId: 'b4' };
  const closing = { closes: { id: 'b4', title: 'Round 4' }, text: null, textSource: 'none' as const, problems: [], blocked: null };
  const base = { round, isCurrent: true, linked: true, close: null, template: 'Results!', waiting: [], board: null, boardRefusal: null };

  it('lists only what applies', () => {
    const full = buildFinishPlan({ ...base, close: closing, board: { slug: 'cup' } });
    expect(full.close).toBe(closing);
    expect(full.results?.text).toBe('Results!');
    expect(full.board).toEqual({ slug: 'cup' });
    expect(full.blocked).toBeNull();
    const bare = buildFinishPlan({ ...base, template: null, round: { ...round, botRoundId: undefined }, linked: false });
    expect(bare).toMatchObject({ close: null, results: null, board: null, problems: [] });
  });

  it('warns about posts still waiting for a look', () => {
    const one = buildFinishPlan({ ...base, waiting: ['a'] });
    expect(one.problems[0]).toContain('1 post is still waiting');
    const two = buildFinishPlan({ ...base, waiting: ['a', 'b'] });
    expect(two.problems[0]).toContain('2 posts are still waiting');
  });

  it('has nothing to post without a results message, and says so', () => {
    const plan = buildFinishPlan({ ...base, template: null });
    expect(plan.results).toBeNull();
    expect(plan.problems.join(' ')).toContain("don't have a results message");
  });

  it('never posts twice, and leaves a past round for the post step', () => {
    expect(buildFinishPlan({ ...base, round: { ...round, botResultsPosted: true } }).results).toBeNull();
    expect(buildFinishPlan({ ...base, isCurrent: false }).results).toBeNull();
  });

  it('drops the board when its server is not set up, saying why', () => {
    const plan = buildFinishPlan({ ...base, board: { slug: 'cup' }, boardRefusal: "That server isn't set up for boards yet." });
    expect(plan.board).toBeNull();
    expect(plan.problems).toContain("That server isn't set up for boards yet.");
  });

  it('refuses a round already locked', () => {
    expect(buildFinishPlan({ ...base, round: { ...round, status: 'locked' } }).blocked).toContain('already locked');
  });
});
