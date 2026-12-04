import { beforeEach, describe, expect, it } from 'vitest';
import { readPublishedBoard as readBoard, seededVisibility } from './board-settings';
import type { LeaderboardBackend } from './leaderboards';

// The publish form used to start every board at "Public" and never ask the
// server, so pressing Update on a private board made it public.

let meta: unknown = null;
let token: string | null = 'token';
let readFails = false;
const reads: string[] = [];

// The session's token and the board backend, as the store and ./api were mocked before.
const loader = {
  getToken: async () => token,
  backend: {
    getMeta: async (slug: string) => {
      reads.push(slug);
      if (readFails) throw new Error('offline');
      return meta;
    },
  } as unknown as LeaderboardBackend,
};

const readPublishedBoard = (slug: string | undefined) => readBoard(loader, slug);

beforeEach(() => {
  meta = null;
  token = 'token';
  readFails = false;
  reads.length = 0;
});

describe("the publish form's board settings", () => {
  it('starts a private board as private', () => {
    expect(seededVisibility({ visibility: 'private' } as never)).toEqual({ visibility: 'private', allowList: '' });
  });

  it('carries an allow-list over, so Update can send it back', () => {
    expect(seededVisibility({ visibility: 'list', allowed_users: ['358', '649'] } as never)).toEqual({ visibility: 'list', allowList: '358 649' });
  });

  it('treats a board from before visibility existed as public', () => {
    expect(seededVisibility({} as never).visibility).toBe('public');
  });

  it('reads what the server has for a published board', async () => {
    meta = { slug: 'cup', visibility: 'private' };
    const state = await readPublishedBoard('cup');
    expect(state).toEqual({ known: true, meta });
    expect(reads).toEqual(['cup']);
  });

  it('says a failed read is unknown, not public', async () => {
    readFails = true;
    expect(await readPublishedBoard('cup')).toEqual({ known: false });
  });

  it('is unknown when signed out, since nothing could be read', async () => {
    token = null;
    expect(await readPublishedBoard('cup')).toEqual({ known: false });
  });

  it('has nothing to read for a board not published yet', async () => {
    expect(await readPublishedBoard(undefined)).toEqual({ known: true, meta: null });
    expect(reads).toEqual([]);
  });

  it('knows a board the server no longer has', async () => {
    meta = null;
    expect(await readPublishedBoard('gone')).toEqual({ known: true, meta: null });
  });
});
