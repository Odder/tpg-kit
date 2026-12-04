// parseThread takes the browser's HTML parser as an option (the parser itself needs a DOM).
// Without it, a paste is read as text even when it carries HTML. With it, a parse that finds
// messages wins; one that finds none, or throws, falls back to the text.
import { describe, expect, it } from 'vitest';
import { parseThread, parseThreadText } from './discord-thread';
import type { ParsedThreadMessage, ThreadMessage } from './thread-types';

const TEXT = 'player-a — Today at 2:47 PM\n48.8584, 2.2945\nImage\n[2:50 PM]player-b @player-c 10.5, 20.5\n30.5, 40.5';
const HTML = '<div class="username">player-d</div><div class="messageContent">1.5, 2.5</div>';
/** Every message gets a fresh random id; the rest is what the parse decided. */
const withoutIds = (ms: ParsedThreadMessage[]) => ms.map(({ id: _id, ...rest }) => rest);

describe('parseThread and the HTML parser', () => {
  const fromText = withoutIds(parseThread({ text: TEXT }));

  it('reads the text', () => {
    expect(fromText.map((m) => [m.username, m.entries.map((e) => [e.player, e.coord.lat, e.viaMention])])).toEqual([
      ['player-a', [['player-a', 48.8584, false]]],
      [
        'player-b',
        [
          ['player-c', 10.5, true],
          ['player-b', 30.5, false],
        ],
      ],
    ]);
    expect(parseThreadText(TEXT)).toHaveLength(2);
  });

  it('without a parser, reads the text even when the paste has HTML', () => {
    expect(withoutIds(parseThread({ text: TEXT, html: HTML }))).toEqual(fromText);
    expect(parseThread({ html: HTML })).toEqual([]);
  });

  it('with a parser, takes what it finds', () => {
    const found: ThreadMessage[] = [
      { username: 'player-d', timestamp: '', body: '1.5, 2.5', imageUrls: ['https://example.invalid/a.png'], hasImageIndicator: true },
    ];
    const seen: string[] = [];
    const out = parseThread(
      { text: TEXT, html: HTML },
      {
        parseHtml: (html) => {
          seen.push(html);
          return found;
        },
      },
    );
    expect(seen).toEqual([HTML]);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ ...found[0], excluded: false, reviewed: false });
    expect(out[0].entries.map((e) => [e.player, e.coord])).toEqual([['player-d', { lat: 1.5, lng: 2.5 }]]);
  });

  it('falls back to the text when the parser finds nothing or throws', () => {
    expect(withoutIds(parseThread({ text: TEXT, html: HTML }, { parseHtml: () => [] }))).toEqual(fromText);
    const boom = () => {
      throw new Error('not Discord markup');
    };
    expect(withoutIds(parseThread({ text: TEXT, html: HTML }, { parseHtml: boom }))).toEqual(fromText);
  });

  it('never calls the parser without HTML', () => {
    let called = false;
    parseThread(
      { text: TEXT, html: '' },
      {
        parseHtml: () => {
          called = true;
          return [];
        },
      },
    );
    expect(called).toBe(false);
  });
});
