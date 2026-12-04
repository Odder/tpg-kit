import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { classifyRosterPaste } from './roster-paste';
import { runRosterPasteScript } from './roster-paste.golden.test-utils';

// The recording (roster-paste.golden.test-utils.ts says how it's made).
const GOLDEN = { classify: [195, 'fdpbihnhcljibnkjannaemgcjaipnkndmhladnebmncjfdhccijlhjlhkgmiecnk'] };

const message = (name: string, ...body: string[]) => [`${name} — Today at 2:47 PM`, ...body].join('\n');

describe('classifyRosterPaste', () => {
  // The thread parser logs every message it reads.
  beforeEach(() => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('reads nothing but white space as empty', () => {
    for (const text of ['', ' ', '\t', '\n', ' \n \n', '\r\n']) expect(classifyRosterPaste(text)).toEqual({ kind: 'empty' });
  });

  it('reads one line as a trimmed query', () => {
    expect(classifyRosterPaste('  player-a ')).toEqual({ kind: 'query', query: 'player-a' });
    expect(classifyRosterPaste('player-a\r')).toEqual({ kind: 'query', query: 'player-a' });
  });

  it('reads two or more lines that are not blank as names, trimmed, CRLF too', () => {
    expect(classifyRosterPaste('player-a\nplayer-b')).toEqual({ kind: 'names', lines: ['player-a', 'player-b'] });
    expect(classifyRosterPaste(' player-a \r\n\r\nplayer-b\r\n')).toEqual({ kind: 'names', lines: ['player-a', 'player-b'] });
  });

  it('reads one line that is not blank, among others, as neither', () => {
    expect(classifyRosterPaste('x\n')).toEqual({ kind: 'other' });
    expect(classifyRosterPaste('\n  x  \n\n')).toEqual({ kind: 'other' });
  });

  it('reads a Discord thread as its submissions, the last of each user', () => {
    const text = [
      message('player-a', '48.8584, 2.2945', 'Image'),
      message('player-b', 'no coordinates', 'Image'),
      message('Player-A', '-33.8568, 151.2153', 'Image'),
    ].join('\n');
    expect(classifyRosterPaste(text)).toEqual({
      kind: 'thread',
      submissions: [{ username: 'Player-A', coordinate: { lat: -33.8568, lng: 151.2153 }, rawBody: '-33.8568, 151.2153\nImage' }],
    });
  });

  it('reads a thread with no submission (no image) as names', () => {
    expect(classifyRosterPaste(message('player-a', '48.8584, 2.2945'))).toEqual({
      kind: 'names',
      lines: ['player-a — Today at 2:47 PM', '48.8584, 2.2945'],
    });
  });

  it('only parses text with a line break for a thread', () => {
    const log = vi.mocked(console.log);
    classifyRosterPaste('player-a — Today at 2:47 PM 48.8584, 2.2945 Image');
    expect(log).not.toHaveBeenCalled();
    classifyRosterPaste(message('player-a', '48.8584, 2.2945', 'Image'));
    expect(log).toHaveBeenCalled();
  });
});

describe('classifyRosterPaste against the recording', () => {
  it('reads every text as the same kind of paste, and parses the same threads', () => {
    expect(runRosterPasteScript({ classifyRosterPaste })).toEqual(GOLDEN);
  });
});
