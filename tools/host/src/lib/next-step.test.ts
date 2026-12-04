import { describe, expect, it } from 'vitest';
import { nextRoundStep, type RoundStepInput } from './next-step';

const NOW = new Date('2027-03-10T12:00').getTime();

/** The current round of a competition, with targets, nothing posted, and nothing on the bot. */
function input(change: Partial<RoundStepInput> = {}, round: Partial<NonNullable<RoundStepInput['round']>> = {}): RoundStepInput {
  return {
    round: { index: 4, status: 'active', hasTargets: true, endTime: '2027-03-11T12:00', place: 'current', ...round },
    currentIndex: 4,
    linked: false,
    botRoundStatus: null,
    posts: 0,
    postsWaiting: 0,
    next: { index: 5, hasTargets: false },
    boardPublished: false,
    boardStale: false,
    now: NOW,
    ...change,
  };
}

const ids = (step: ReturnType<typeof nextRoundStep>) => [step.primary?.id ?? null, step.secondary?.id ?? null];

describe('the next step, on the bot', () => {
  const linked = (change: Partial<RoundStepInput> = {}, round: Partial<NonNullable<RoundStepInput['round']>> = {}) => input({ linked: true, ...change }, round);

  it('asks for targets first', () => {
    expect(ids(nextRoundStep(linked({}, { hasTargets: false })))).toEqual(['generate', null]);
  });

  it('starts the round on Discord once it has them', () => {
    const step = nextRoundStep(linked());
    expect(ids(step)).toEqual(['start', null]);
    expect(step.primary).toMatchObject({ label: 'Start round 4', round: 4 });
  });

  it('treats a round only set to open by itself as not started', () => {
    expect(ids(nextRoundStep(linked({ botRoundStatus: 'scheduled' }, { botRoundId: 'b4' })))).toEqual(['start', null]);
  });

  it('finishes an open round in one go, with a plain end or review on the side', () => {
    const quiet = nextRoundStep(linked({ botRoundStatus: 'open' }, { botRoundId: 'b4' }));
    expect(ids(quiet)).toEqual(['finish', 'end']);
    expect(quiet.primary).toMatchObject({ label: 'Finish round', parts: ['close', 'lock', 'post'] });
    expect(quiet.primary?.hint).toBe('Closes it on Discord, locks it and posts the results.');
    expect(quiet.secondary).toMatchObject({ label: 'End round now', endsAt: '2027-03-11T12:00' });
    const busy = nextRoundStep(linked({ botRoundStatus: 'open', posts: 5, postsWaiting: 2 }, { botRoundId: 'b4' }));
    expect(ids(busy)).toEqual(['finish', 'review']);
    expect(busy.secondary?.count).toBe(2);
  });

  it('says an open round with no end time stays open', () => {
    const step = nextRoundStep(linked({ botRoundStatus: 'open' }, { botRoundId: 'b4', endTime: undefined }));
    expect(step.secondary?.endsAt).toBeUndefined();
    expect(step.secondary?.hint).toContain('stays open');
  });

  it('adds the board to what finishing does, when one is published', () => {
    const step = nextRoundStep(linked({ botRoundStatus: 'open', boardPublished: true }, { botRoundId: 'b4' }));
    expect(step.primary).toMatchObject({ id: 'finish', parts: ['close', 'lock', 'post', 'board'] });
    expect(step.primary?.hint).toBe('Closes it on Discord, locks it, posts the results and updates your board.');
  });

  it('leaves out what has been done already, and closes nothing already closed', () => {
    expect(nextRoundStep(linked({ botRoundStatus: 'closed' }, { botRoundId: 'b4' })).primary).toMatchObject({ id: 'finish', parts: ['lock', 'post'] });
    expect(nextRoundStep(linked({ botRoundStatus: 'closed' }, { botRoundId: 'b4', resultsPosted: true })).primary).toMatchObject({ id: 'lock' });
  });

  it('asks for targets for a round opened from Discord without any', () => {
    expect(ids(nextRoundStep(linked({ botRoundStatus: 'open' }, { botRoundId: 'b4', hasTargets: false })))).toEqual(['generate', 'end']);
  });

  it('reviews what is waiting once it has closed, then finishes', () => {
    expect(ids(nextRoundStep(linked({ botRoundStatus: 'closed', posts: 6, postsWaiting: 3 }, { botRoundId: 'b4' })))).toEqual(['review', 'finish']);
    expect(ids(nextRoundStep(linked({ botRoundStatus: 'closed', posts: 6 }, { botRoundId: 'b4' })))).toEqual(['finish', null]);
  });

  it("goes on what's here while the bot round's state isn't known yet", () => {
    expect(ids(nextRoundStep(linked({ botRoundStatus: null, posts: 2, postsWaiting: 1 }, { botRoundId: 'b4' })))).toEqual(['review', 'finish']);
  });

  it('posts the results of a locked round, then moves on', () => {
    const step = nextRoundStep(linked({ botRoundStatus: 'closed' }, { status: 'locked', botRoundId: 'b4' }));
    expect(ids(step)).toEqual(['postResults', 'next']);
    expect(ids(nextRoundStep(linked({ botRoundStatus: 'closed' }, { status: 'locked', botRoundId: 'b4', resultsPosted: true })))).toEqual(['next', 'unlock']);
  });

  it('ends a locked round still open on Discord before its results can go', () => {
    const step = nextRoundStep(linked({ botRoundStatus: 'open' }, { status: 'locked', botRoundId: 'b4' }));
    expect(ids(step)).toEqual(['end', 'unlock']);
    expect(step.primary).toMatchObject({ label: 'End round on Discord', endsAt: '2027-03-11T12:00' });
    // From another round, the way back stays on offer.
    expect(ids(nextRoundStep(linked({ botRoundStatus: 'open' }, { status: 'locked', botRoundId: 'b2', place: 'past', index: 2 })))).toEqual(['end', 'current']);
    // Once it's closed there, its results.
    expect(ids(nextRoundStep(linked({ botRoundStatus: 'closed' }, { status: 'locked', botRoundId: 'b4' })))).toEqual(['postResults', 'next']);
  });

  it('opens the next round on Discord in the same click when it has targets', () => {
    const ready = nextRoundStep(linked({ next: { index: 5, hasTargets: true } }, { status: 'locked', botRoundId: 'b4', resultsPosted: true }));
    expect(ready.primary).toMatchObject({ id: 'next', label: 'Start round 5', round: 5, opensOnBot: true });
    const bare = nextRoundStep(linked({}, { status: 'locked', botRoundId: 'b4', resultsPosted: true }));
    expect(bare.primary?.opensOnBot).toBe(false);
  });

  it("doesn't ask for results from a round that was never on the bot", () => {
    expect(ids(nextRoundStep(linked({}, { status: 'locked' })))).toEqual(['next', 'unlock']);
  });
});

describe('the next step, without the bot', () => {
  it('asks for targets, then an announcement', () => {
    expect(ids(nextRoundStep(input({}, { hasTargets: false })))).toEqual(['generate', null]);
    expect(ids(nextRoundStep(input()))).toEqual(['announce', 'paste']);
  });

  it('brings the posts in once the round is over', () => {
    expect(ids(nextRoundStep(input({}, { endTime: '2027-03-10T11:00' })))).toEqual(['paste', 'lock']);
  });

  it('keeps a plain lock with no board and no bot, and finishes when there is a board', () => {
    expect(nextRoundStep(input({ posts: 4 })).primary?.label).toBe('Lock results');
    const withBoard = nextRoundStep(input({ posts: 4, boardPublished: true }));
    expect(withBoard.primary).toMatchObject({ id: 'finish', label: 'Finish round', parts: ['lock', 'board'] });
    expect(withBoard.primary?.hint).toBe('Locks it and updates your board.');
  });

  it('picks up a board that fell behind, once the round is locked', () => {
    expect(ids(nextRoundStep(input({ boardPublished: true, boardStale: true }, { status: 'locked' })))).toEqual(['updateBoard', 'next']);
    expect(ids(nextRoundStep(input({ boardPublished: true, boardStale: true }, { status: 'locked', place: 'past', index: 2 })))).toEqual([
      'updateBoard',
      'current',
    ]);
    expect(ids(nextRoundStep(input({ boardPublished: true }, { status: 'locked' })))).toEqual(['next', 'unlock']);
  });

  it('reviews, then locks, then moves on', () => {
    expect(ids(nextRoundStep(input({ posts: 4, postsWaiting: 4 })))).toEqual(['review', 'lock']);
    expect(ids(nextRoundStep(input({ posts: 4 })))).toEqual(['lock', 'paste']);
    const locked = nextRoundStep(input({}, { status: 'locked' }));
    expect(ids(locked)).toEqual(['next', 'unlock']);
    expect(locked.primary).toMatchObject({ round: 5, opensOnBot: false });
  });

  it("never offers the bot's steps, even with a bot round left from before", () => {
    const all = [input({ botRoundStatus: 'open' }, { botRoundId: 'b4' }), input({}, { status: 'locked', botRoundId: 'b4' })].map((each) =>
      ids(nextRoundStep(each)),
    );
    expect(all.flat()).not.toContain('start');
    expect(all.flat()).not.toContain('end');
    expect(all.flat()).not.toContain('postResults');
  });
});

describe('the next step, on another round', () => {
  it('goes back from a locked round, or posts its results first', () => {
    expect(ids(nextRoundStep(input({}, { status: 'locked', place: 'past', index: 2 })))).toEqual(['current', 'unlock']);
    expect(nextRoundStep(input({}, { status: 'locked', place: 'past' })).primary?.label).toBe('Back to round 4');
    expect(ids(nextRoundStep(input({ linked: true }, { status: 'locked', place: 'past', botRoundId: 'b2' })))).toEqual(['postResults', 'current']);
  });

  it('locks a past round that was reopened', () => {
    expect(ids(nextRoundStep(input({}, { place: 'past', index: 2 })))).toEqual(['lock', 'current']);
  });

  it('sets a round up ahead, then makes it current', () => {
    expect(ids(nextRoundStep(input({}, { place: 'future', index: 6, hasTargets: false })))).toEqual(['generate', 'current']);
    expect(ids(nextRoundStep(input({}, { place: 'future', index: 6 })))).toEqual(['makeCurrent', 'current']);
  });

  it('has nothing to offer with no round', () => {
    expect(nextRoundStep({ ...input(), round: null })).toEqual({ primary: null, secondary: null });
  });
});
